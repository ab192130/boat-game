import {
  CanvasTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  type Texture,
} from 'three'
import type { Sea } from '../ocean/spectrum.ts'
import type { World } from '../render/world.ts'
import type { Vessel } from '../simulation/vessel.ts'
import common from '../render/common.glsl?raw'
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
  private next = 0
  private turn = 0

  constructor(world: World) {
    const textures = [rippleRingTexture(3), rippleRingTexture(11), rippleRingTexture(29)]
    const geometry = new PlaneGeometry(1, 1)
    geometry.rotateX(-Math.PI / 2)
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
          uniform float uLife;
          varying vec2 vUv;
          void main() {
            float ink = texture2D(uRing, vUv).a;
            // Fade in quickly, then out as the ring spreads.
            float fade = smoothstep(0., .12, uLife) * (1. - smoothstep(.45, 1., uLife));
            float day = uToon * smoothstep(.15, .5, uDay);
            float a = ink * fade * day * .9;
            if (a < .01) discard;
            gl_FragColor = vec4(vec3(.93,.97,.98) * (.35 + .65 * uDay), a);
          }`,
      })
      const mesh = new Mesh(geometry, material)
      mesh.visible = false
      mesh.frustumCulled = false
      mesh.renderOrder = 2
      this.group.add(mesh)
      this.rings.push({ mesh, material, born: -1e9, x: 0, z: 0, heading: 0 })
    }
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
    for (const ring of this.rings) {
      const life = (time - ring.born) / LIFE
      ring.mesh.visible = life >= 0 && life < 1
      if (!ring.mesh.visible) continue
      ring.material.uniforms.uLife.value = life
      // Oval round the hull: starts just outside it and spreads to ~3x.
      const grow = 1 + life * 1.6
      ring.mesh.scale.set(7.5 * grow, 1, 17 * grow)
      ring.mesh.rotation.y = -ring.heading
      ring.mesh.position.set(ring.x, sea.height(ring.x, ring.z) + 0.1, ring.z)
    }
  }
}
