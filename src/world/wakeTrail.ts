import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  RepeatWrapping,
  ShaderMaterial,
  type Texture,
} from 'three'
import type { Sea } from '../ocean/spectrum.ts'
import type { World } from '../render/world.ts'
import type { Vessel } from '../simulation/vessel.ts'
import common from '../render/common.glsl?raw'
import { randomStream, TAU } from '../simulation/math.ts'

// Stylised wake, the way painted-look games draw it: ribbons laid on the
// water along the path the boat took, carrying a hand-drawn foam texture that
// scrolls along them. Two thin lines peel off the bow and open out in a V;
// a wider, broken trail runs straight back from the stern.

// A tileable strip of "hand-drawn" foam: a few wavy strokes that swell and
// taper along their length, with gaps, drawn into a canvas once. The U axis
// runs along the ribbon, V across it.
export function foamStrokeTexture(seed = 7): Texture {
  const w = 1024,
    h = 128
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')!
  g.clearRect(0, 0, w, h)
  g.strokeStyle = '#fff'
  g.lineCap = 'round'
  const rand = randomStream(seed)
  const strokes = [
    { y: 0.5, amp: 0.12, width: 7 },
    { y: 0.28, amp: 0.08, width: 4 },
    { y: 0.72, amp: 0.09, width: 4.5 },
    { y: 0.14, amp: 0.05, width: 2.5 },
    { y: 0.86, amp: 0.05, width: 2.5 },
  ]
  for (const s of strokes) {
    // Each stroke is drawn as dashes along the strip; the wave uses whole
    // periods across the width so the strip tiles.
    const f1 = 2 + Math.floor(rand() * 3),
      f2 = 5 + Math.floor(rand() * 4)
    const p1 = rand() * TAU,
      p2 = rand() * TAU
    const dashes = 3 + Math.floor(rand() * 3)
    for (let d = 0; d < dashes; d++) {
      const start = (d + rand() * 0.25) / dashes
      const len = (0.45 + rand() * 0.4) / dashes
      const steps = 60
      for (let i = 0; i < steps; i++) {
        const a = start + (len * i) / steps,
          b = start + (len * (i + 1)) / steps
        // Swell in the middle of the dash, taper at both ends.
        const t = (i + 0.5) / steps
        g.lineWidth = s.width * Math.sin(t * Math.PI) ** 0.7 + 0.5
        const y = (u: number) =>
          (s.y + s.amp * 0.6 * Math.sin(u * TAU * f1 + p1) + s.amp * 0.4 * Math.sin(u * TAU * f2 + p2)) * h
        g.beginPath()
        g.moveTo((a % 1) * w, y(a))
        g.lineTo((b % 1) * w + (b % 1 < a % 1 ? w : 0), y(b))
        g.stroke()
        // Draw the wrapped copy so dashes crossing the seam tile cleanly.
        if (b > 1) {
          g.beginPath()
          g.moveTo((a % 1) * w - w, y(a))
          g.lineTo((b % 1) * w, y(b))
          g.stroke()
        }
      }
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.wrapS = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.anisotropy = 4
  return texture
}

// A tileable sheet of hand-drawn wave lines for the open sea: short arcs
// lying roughly along U (the crest direction), each swelling and tapering,
// scattered so the sheet has no visible rows. Drawn once into a canvas.
export function waveLinesTexture(seed = 17): Texture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.strokeStyle = '#fff'
  g.lineCap = 'round'
  const rand = randomStream(seed)
  const count = 42
  for (let n = 0; n < count; n++) {
    const cx = rand() * size,
      cy = rand() * size
    const len = 40 + rand() * 90
    const bend = (rand() - 0.5) * 0.9
    const tilt = (rand() - 0.5) * 0.35
    const thick = 2.5 + rand() * 4.5
    const steps = 30
    // Draw each arc at the 9 wrapped offsets so the sheet tiles.
    for (let ox = -1; ox <= 1; ox++)
      for (let oy = -1; oy <= 1; oy++)
        for (let i = 0; i < steps; i++) {
          const pt = (u: number) => {
            const x = (u - 0.5) * len
            const y = bend * (x * x) / len + tilt * x
            return [cx + ox * size + x, cy + oy * size + y]
          }
          const t = (i + 0.5) / steps
          g.lineWidth = thick * Math.sin(t * Math.PI) ** 0.9 + 0.3
          const [x0, y0] = pt(i / steps)
          const [x1, y1] = pt((i + 1) / steps)
          g.beginPath()
          g.moveTo(x0, y0)
          g.lineTo(x1, y1)
          g.stroke()
        }
  }
  const texture = new CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.anisotropy = 8
  return texture
}

const POINTS = 90 // samples along each ribbon
const SPACING = 1.1 // metres travelled between samples
const LIFE = 14 // seconds a sample lives

interface Ribbon {
  mesh: Mesh
  // Lateral offset from the boat's centre line at birth (m) and how fast it
  // spreads outwards per second; width at birth and growth per second.
  offset: number
  spread: number
  width: number
  grow: number
  // Where along the hull it starts (m ahead of centre).
  ahead: number
  // How long (m) one repeat of the stroke texture covers.
  repeat: number
  strength: number
}

export class WakeTrail {
  readonly group = new Group()
  private ribbons: Ribbon[] = []
  // Ring buffer of samples: centre x,z; side vector x,z; birth time; speed.
  private px = new Float32Array(POINTS)
  private pz = new Float32Array(POINTS)
  private sx = new Float32Array(POINTS)
  private sz = new Float32Array(POINTS)
  private born = new Float32Array(POINTS).fill(-1e9)
  private power = new Float32Array(POINTS)
  private dist = new Float32Array(POINTS)
  private head = 0
  private count = 0
  private travelled = 0
  private lastX = NaN
  private lastZ = NaN

  constructor(world: World) {
    const texture = foamStrokeTexture()
    const material = new ShaderMaterial({
      uniforms: { ...world, uStroke: { value: texture } },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: `
        attribute vec2 trail;
        attribute float fade;
        varying vec2 vTrail;
        varying float vFade;
        void main() {
          vTrail = trail;
          vFade = fade;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader:
        common +
        `
        uniform sampler2D uStroke;
        varying vec2 vTrail;
        varying float vFade;
        void main() {
          float ink = texture2D(uStroke, vTrail).a;
          // Same near-white as the drawn foam on the water, lit by the day.
          vec3 col = vec3(.93,.97,.98) * (.35 + .65 * uDay);
          float day = uToon * smoothstep(.15, .5, uDay);
          float a = ink * vFade * day;
          if (a < .01) discard;
          gl_FragColor = vec4(col, a);
        }`,
    })
    // Bow lines peel off each side and open out; the stern trail runs back.
    const specs: Omit<Ribbon, 'mesh'>[] = [
      { offset: -2.3, spread: -0.9, width: 1.1, grow: 0.12, ahead: 4.5, repeat: 22, strength: 1 },
      { offset: 2.3, spread: 0.9, width: 1.1, grow: 0.12, ahead: 4.5, repeat: 22, strength: 1 },
      { offset: 0, spread: 0, width: 3.2, grow: 0.35, ahead: -6.5, repeat: 26, strength: 0.85 },
    ]
    for (const spec of specs) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(POINTS * 2 * 3), 3))
      geometry.setAttribute('trail', new BufferAttribute(new Float32Array(POINTS * 2 * 2), 2))
      geometry.setAttribute('fade', new BufferAttribute(new Float32Array(POINTS * 2), 1))
      const index: number[] = []
      for (let i = 0; i < POINTS - 1; i++) {
        const a = i * 2
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
      geometry.setIndex(index)
      const mesh = new Mesh(geometry, material)
      mesh.frustumCulled = false
      mesh.renderOrder = 2
      this.group.add(mesh)
      this.ribbons.push({ ...spec, mesh })
    }
  }

  update(vessel: Vessel, sea: Sea, time: number) {
    const x = vessel.position.x,
      z = vessel.position.z
    if (Number.isNaN(this.lastX)) {
      this.lastX = x
      this.lastZ = z
    }
    const step = Math.hypot(x - this.lastX, z - this.lastZ)
    // A teleport (debug jump) clears the trail instead of drawing a streak.
    if (step > 40) this.count = 0
    this.travelled += Math.min(step, 40)
    this.lastX = x
    this.lastZ = z
    const fx = Math.sin(vessel.heading),
      fz = -Math.cos(vessel.heading)
    const speed = Math.hypot(vessel.course.x, vessel.course.z)
    // Lay a new sample every SPACING metres; keep the newest one glued to the
    // hull so the ribbons start right at the boat.
    const due = this.count === 0 || this.travelled - this.dist[(this.head + POINTS - 1) % POINTS] >= SPACING
    const slot = due ? this.head : (this.head + POINTS - 1) % POINTS
    this.px[slot] = x
    this.pz[slot] = z
    this.sx[slot] = -fz
    this.sz[slot] = fx
    this.power[slot] = Math.min(1, Math.max(0, (speed - 1.2) / 6))
    if (due) {
      this.born[slot] = time
      this.dist[slot] = this.travelled
      this.head = (this.head + 1) % POINTS
      this.count = Math.min(POINTS, this.count + 1)
    }
    for (const ribbon of this.ribbons) this.write(ribbon, sea, time)
  }

  private write(r: Ribbon, sea: Sea, time: number) {
    const geometry = r.mesh.geometry
    const pos = geometry.getAttribute('position') as BufferAttribute
    const uv = geometry.getAttribute('trail') as BufferAttribute
    const fade = geometry.getAttribute('fade') as BufferAttribute
    const p = pos.array as Float32Array,
      t = uv.array as Float32Array,
      f = fade.array as Float32Array
    for (let i = 0; i < POINTS; i++) {
      // i = 0 is the newest sample.
      const k = (this.head + POINTS - 1 - i) % POINTS
      const live = i < this.count
      const age = live ? Math.max(0, time - this.born[k]) : LIFE
      const life = Math.max(0, 1 - age / LIFE)
      // Samples sit on the boat's path; bow lines start ahead of the centre.
      const cx = this.px[k],
        cz = this.pz[k]
      // The heading at that sample: side is (-fz, fx), so forward is (side.z, -side.x).
      const sfx = this.sz[k],
        sfz = -this.sx[k]
      // Bow lines start ahead of the centre and slide back to it as they age.
      const along = r.ahead * Math.max(0, 1 - age * 0.6)
      // The lines meander a little as they spread, like a drawn squiggle.
      const lateral = r.offset + r.spread * age + Math.sin(this.dist[k] * 0.33 + r.offset) * 0.45 * Math.min(1, age * 0.5)
      const mx = cx + sfx * along + this.sx[k] * lateral
      const mz = cz + sfz * along + this.sz[k] * lateral
      const half = (r.width + r.grow * age) * 0.5
      for (let s = 0; s < 2; s++) {
        const sign = s === 0 ? -1 : 1
        const vx = mx + this.sx[k] * half * sign
        const vz = mz + this.sz[k] * half * sign
        const o = (i * 2 + s) * 3
        p[o] = vx
        p[o + 1] = sea.height(vx, vz) + 0.12
        p[o + 2] = vz
        const q = (i * 2 + s) * 2
        // U follows distance travelled so the strokes stay put on the water.
        t[q] = this.dist[k] / r.repeat
        t[q + 1] = s
        // Fade in just behind the hull, out with age; only while moving.
        f[i * 2 + s] = live ? r.strength * this.power[k] * life * Math.min(1, i / 2) : 0
      }
    }
    pos.needsUpdate = true
    uv.needsUpdate = true
    fade.needsUpdate = true
  }
}
