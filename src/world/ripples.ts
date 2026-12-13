import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  type Texture,
  Vector3,
} from 'three'
import type { Sea } from '../ocean/spectrum.ts'
import type { World } from '../render/world.ts'
import type { Vessel } from '../simulation/vessel.ts'
import common from '../render/common.glsl?raw'
import { HULL_PROFILE, hullPoint } from '../boat/hull.ts'
import { TOY_BOW, TOY_PROFILE, TOY_STERN, toyHullPoint } from '../boat/toyBoat.ts'
import { randomStream, TAU } from '../simulation/math.ts'

// Stylised ripple rings, drawn the way painted-look games do it: a flat decal
// with a hand-drawn ring on it, laid on the water round something floating
// still. It grows outwards and fades, and a new one starts every so often.

// One hand-drawn ring: a few arcs with gaps, each swelling in the middle and
// tapering to a point, with a slight wobble so it never reads as a circle tool.
export function rippleRingTexture(seed = 3): Texture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.strokeStyle = '#fff'
  g.lineCap = 'round'
  const rand = randomStream(seed)
  const arcs = 4
  const start = rand() * TAU
  for (let a = 0; a < arcs; a++) {
    const from = start + (a / arcs) * TAU + rand() * 0.25
    const span = (TAU / arcs) * (0.5 + rand() * 0.3)
    const steps = 48
    const radius = (i: number) => size * (0.43 + 0.006 * Math.sin(i * 0.25 + a * 2.1))
    for (let i = 0; i < steps; i++) {
      const t0 = from + (span * i) / steps,
        t1 = from + (span * (i + 1)) / steps
      const t = (i + 0.5) / steps
      g.lineWidth = 5 * Math.sin(t * Math.PI) ** 0.8 + 0.4
      g.beginPath()
      g.moveTo(size / 2 + Math.cos(t0) * radius(i), size / 2 + Math.sin(t0) * radius(i))
      g.lineTo(size / 2 + Math.cos(t1) * radius(i + 1), size / 2 + Math.sin(t1) * radius(i + 1))
      g.stroke()
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.anisotropy = 4
  return texture
}

const POOL = 6
const RES = 24 // grid cells across a ring card
const PERIOD = 1.7 // seconds between rings
const LIFE = 5 // seconds a ring lives

interface Ring {
  mesh: Mesh
  material: ShaderMaterial
  born: number
  x: number
  z: number
  heading: number
}

export class Ripples {
  readonly group = new Group()
  private rings: Ring[] = []
  private outline: Waterline
  private toon: { value: number }
  private readonly base: Float32Array
  private next = 0
  private turn = 0

  constructor(world: World) {
    const textures = [rippleRingTexture(3), rippleRingTexture(11), rippleRingTexture(29)]
    // Subdivided so every vertex can sit on the waves; a flat card at the
    // centre's height gets cut by the crests round it.
    const template = new PlaneGeometry(1, 1, RES, RES)
    template.rotateX(-Math.PI / 2)
    this.base = Float32Array.from(template.getAttribute('position').array)
    for (let i = 0; i < POOL; i++) {
      const material = new ShaderMaterial({
        uniforms: { ...world, uRing: { value: textures[i % textures.length] }, uLife: { value: 1 } },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          }`,
        fragmentShader:
          common +
          `
          uniform sampler2D uRing;
          uniform sampler2D uFoam;
          uniform float uLife;
          varying vec2 vUv;
          void main() {
            // Soften the drawn ring into foam: a blurred read of the stroke
            // thresholded against bubbly noise gives round, lumpy edges.
            float soft = texture2D(uRing, vUv, 2.).a;
            float bub = texture2D(uFoam, vUv * 3.1 + uLife * .2).r;
            float lump = soft * (.65 + .7 * bub);
            float ink = smoothstep(.22, .22 + fwidth(lump) * 2.5 + .04, lump);
            // Fade in quickly, then out as the ring spreads.
            float fade = smoothstep(0., .12, uLife) * (1. - smoothstep(.45, 1., uLife));
            float day = uToon;
            float a = ink * fade * day * .9;
            if (a < .01) discard;
            gl_FragColor = vec4(toonFoamColor(), a);
          }`,
      })
      const mesh = new Mesh(template.clone(), material)
      mesh.visible = false
      mesh.frustumCulled = false
      mesh.renderOrder = 2
      this.group.add(mesh)
      this.rings.push({ mesh, material, born: -1e9, x: 0, z: 0, heading: 0 })
    }
    this.outline = new Waterline(world)
    this.toon = world.uToon
    this.group.add(this.outline.mesh)
  }

  update(vessel: Vessel, sea: Sea, time: number) {
    // Engine speed through the water; the current drifts a held boat too.
    const speed = Math.abs(vessel.speed)
    // A boat lying still (or nearly) sends out a ring every PERIOD seconds.
    if (speed < 1.5 && time >= this.next) {
      const ring = this.rings[this.turn]
      this.turn = (this.turn + 1) % POOL
      ring.born = time
      ring.x = vessel.position.x
      ring.z = vessel.position.z
      ring.heading = vessel.heading
      this.next = time + PERIOD
    }
    if (speed >= 1.5) this.next = Math.min(this.next, time + 0.4)
    this.outline.hull = this.toon.value > 0.5 ? TOY : STEEL
    this.outline.update(vessel, sea, time, speed)
    for (const ring of this.rings) {
      const life = (time - ring.born) / LIFE
      ring.mesh.visible = life >= 0 && life < 1
      if (!ring.mesh.visible) continue
      ring.material.uniforms.uLife.value = life
      // Oval round the hull: starts just outside it and spreads to ~3x.
      const grow = 1 + life * 1.6
      // Lay the ring on the water vertex by vertex, in world space.
      const sx = 7.5 * grow,
        sz = 17 * grow
      const c = Math.cos(ring.heading),
        sn = Math.sin(ring.heading)
      const pos = ring.mesh.geometry.getAttribute('position') as BufferAttribute
      const arr = pos.array as Float32Array
      for (let v = 0; v < arr.length; v += 3) {
        const lx = this.base[v] * sx,
          lz = this.base[v + 2] * sz
        const wx = ring.x + lx * c - lz * sn
        const wz = ring.z + lx * sn + lz * c
        arr[v] = wx
        arr[v + 1] = sea.height(wx, wz) + 0.1
        arr[v + 2] = wz
      }
      pos.needsUpdate = true
    }
  }
}

// Where the hull actually cuts the water: for each station on each side,
// walk the hull section (boat/hull.ts) from gunwale to keel in world space,
// with the boat's real heave, pitch and roll, and take the point where it
// crosses the sea surface. Stations wholly clear of the water (a bow lifted
// on a swell) have no contact, and the line breaks there.
const STATIONS = 44
// The steel boat's hull, or the toy tug's in the toon style.
const STEEL = { point: hullPoint, profile: HULL_PROFILE, bow: -6.76, stern: 6.26 }
const TOY = { point: toyHullPoint, profile: TOY_PROFILE, bow: TOY_BOW, stern: TOY_STERN }

class Waterline {
  hull = STEEL
  readonly mesh: Mesh
  private readonly count: number
  private readonly p = new Vector3()
  private readonly cx = new Float32Array(STATIONS * 2 + 1)
  private readonly cz = new Float32Array(STATIONS * 2 + 1)
  private readonly cy = new Float32Array(STATIONS * 2 + 1)
  private readonly ok = new Uint8Array(STATIONS * 2 + 1)
  private alpha = 0
  private pace = 0
  private readonly station = new Float32Array(STATIONS * 2)

  constructor(world: World) {
    // Loop: starboard stern -> bow, port bow -> stern, back to the start
    // across the transom.
    this.count = STATIONS * 2
    const n = this.count
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array((n + 1) * 2 * 3), 3))
    geometry.setAttribute('across', new BufferAttribute(new Float32Array((n + 1) * 2), 1))
    geometry.setAttribute('touch', new BufferAttribute(new Float32Array((n + 1) * 2), 1))
    const index: number[] = []
    for (let i = 0; i < n; i++) {
      const a = i * 2
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
    geometry.setIndex(index)
    const across = geometry.getAttribute('across') as BufferAttribute
    for (let i = 0; i <= n; i++) {
      across.setX(i * 2, 0)
      across.setX(i * 2 + 1, 1)
    }
    const material = new ShaderMaterial({
      uniforms: { ...world, uAlpha: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: 2,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: `
        attribute float across;
        attribute float touch;
        varying float vAcross;
        varying float vTouch;
        varying vec2 vXZ;
        void main() {
          vAcross = across;
          vTouch = touch;
          vXZ = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader:
        common +
        `
        uniform float uAlpha;
        uniform sampler2D uFoam;
        varying float vAcross;
        varying float vTouch;
        varying vec2 vXZ;
        void main() {
          // Foam, not a ruled line: a rounded profile across the band whose
          // outer edge is bitten into soft bubbly lumps by the foam texture.
          float bub = texture2D(uFoam, vXZ * .35 + uTime * .03).r * .6
                    + texture2D(uFoam, vXZ * .9 - uTime * .05).r * .4;
          float body = 1. - vAcross;
          float edge = body - (1. - bub) * .55;
          float aa = fwidth(edge) * 2.5 + .02;
          float ink = smoothstep(0., aa, edge) * smoothstep(.2, .8, vTouch);
          float day = uToon;
          float a = ink * uAlpha * day * .95;
          if (a < .01) discard;
          gl_FragColor = vec4(toonFoamColor(), a);
        }`,
    })
    this.mesh = new Mesh(geometry, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
    this.mesh.visible = false
  }

  // World position of a hull skin point.
  private world(vessel: Vessel, side: number, z: number, w: number, h: number) {
    const [x, y, zz] = this.hull.point(side, z, w, h)
    return this.p.set(x, y, zz).applyQuaternion(vessel.attitude).add(vessel.position)
  }

  // Contact point at one station, or false if the section is clear of the sea.
  private contact(vessel: Vessel, sea: Sea, side: number, z: number, k: number) {
    const profile = this.hull.profile
    let prev = this.world(vessel, side, z, profile[0][0], profile[0][1])
    let px = prev.x,
      py = prev.y,
      pz = prev.z,
      pd = py - sea.height(px, pz)
    if (pd <= 0) {
      // Gunwale under water: contact at the gunwale.
      this.cx[k] = px
      this.cy[k] = py
      this.cz[k] = pz
      return true
    }
    for (let j = 1; j < profile.length; j++) {
      const q = this.world(vessel, side, z, profile[j][0], profile[j][1])
      const d = q.y - sea.height(q.x, q.z)
      if (d <= 0) {
        const t = pd / (pd - d)
        this.cx[k] = px + (q.x - px) * t
        this.cy[k] = py + (q.y - py) * t
        this.cz[k] = pz + (q.z - pz) * t
        return true
      }
      px = q.x
      py = q.y
      pz = q.z
      pd = d
    }
    // Clear of the water: keep a sensible place for the (hidden) vertices.
    const rest = this.world(vessel, side, z, 0.97, 0)
    this.cx[k] = rest.x
    this.cy[k] = rest.y
    this.cz[k] = rest.z
    return false
  }

  update(vessel: Vessel, sea: Sea, time: number, speed: number) {
    // Always on: the contact line seats the hull in the water, moving or not.
    this.alpha += (1 - this.alpha) * 0.05
    // 0 at rest, 1 at a brisk cruise.
    const pace = Math.min(1, speed / 9)
    this.pace += (pace - this.pace) * 0.08
    this.mesh.visible = this.alpha > 0.02
    if (!this.mesh.visible) return
    ;(this.mesh.material as ShaderMaterial).uniforms.uAlpha.value = this.alpha
    const n = this.count
    for (let i = 0; i < n; i++) {
      const starboard = i < STATIONS
      const t = starboard ? i / (STATIONS - 1) : (i - STATIONS) / (STATIONS - 1)
      // Starboard runs stern to bow, port bow to stern.
      const { bow, stern } = this.hull
      const z = starboard ? stern - (stern - bow) * t : bow + (stern - bow) * t
      this.station[i] = z
      this.ok[i] = this.contact(vessel, sea, starboard ? 1 : -1, z, i) ? 1 : 0
    }
    const pos = this.mesh.geometry.getAttribute('position') as BufferAttribute
    const touch = this.mesh.geometry.getAttribute('touch') as BufferAttribute
    const arr = pos.array as Float32Array
    for (let i = 0; i <= n; i++) {
      const k = i % n
      // Outward = perpendicular of the loop's tangent in the water plane.
      // The loop runs clockwise seen from above, so outward is (-tz, tx)
      // after the sign check against the boat centre below.
      const a = (k + n - 1) % n,
        b = (k + 1) % n
      let tx = this.cx[b] - this.cx[a],
        tz = this.cz[b] - this.cz[a]
      const len = Math.hypot(tx, tz) || 1
      tx /= len
      tz /= len
      let nx = -tz,
        nz = tx
      if (nx * (this.cx[k] - vessel.position.x) + nz * (this.cz[k] - vessel.position.z) < 0) {
        nx = -nx
        nz = -nz
      }
      const weight = 0.75 + 0.35 * Math.sin((k / n) * Math.PI * 6 + 1.3) + 0.2 * Math.sin((k / n) * Math.PI * 14)
      // Wide enough to show past the hull's flare when seen from above.
      // Under way the foam piles up at the bow and spreads behind the
      // transom, while the sides stay a thin line.
      const z = this.station[k]
      const bow = Math.max(0, Math.min(1, (-z - 2.5) / 4))
      const stern = Math.max(0, Math.min(1, (z - 4) / 2.2))
      const surge = this.pace * (bow * 1.4 + stern * 0.9)
      const width = 0.3 + (0.28 + 0.06 * Math.sin(time * (1.4 + 3 * this.pace) + k * 0.35)) * weight + surge
      const live = this.ok[k] ? 1 : 0
      for (let e = 0; e < 2; e++) {
        // Start a touch inside the contact so no water shows at the hull.
        const o = -0.1 + e * width
        const wx = this.cx[k] + nx * o,
          wz = this.cz[k] + nz * o
        const j = (i * 2 + e) * 3
        arr[j] = wx
        arr[j + 1] = (live ? this.cy[k] : sea.height(wx, wz)) + 0.06
        arr[j + 2] = wz
        touch.setX(i * 2 + e, live)
      }
    }
    pos.needsUpdate = true
    touch.needsUpdate = true
  }
}
