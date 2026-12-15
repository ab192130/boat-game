import { IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, ShaderMaterial, Vector3 } from 'three'
import type { Vessel } from '../simulation/vessel.ts'
import type { World } from '../render/world.ts'
import common from '../render/common.glsl?raw'
import { TOY_FUNNEL } from './toyBoat.ts'

// Stylised funnel smoke for the toy tug: round, two-tone cotton puffs that
// swell as they rise and shrink away (no transparency, as in a painted toy
// world). A lazy trickle at cruise, a stream of fat puffs under turbo.
const COUNT = 48
const LIFE = 2.4

interface Puff {
  age: number
  size: number
  pos: Vector3
  vel: Vector3
  spin: number
}

export class Smoke {
  readonly mesh: InstancedMesh
  private puffs: Puff[] = []
  private next = 0
  private carry = 0
  private matrix = new Matrix4()
  private q = new Quaternion()
  private s = new Vector3()
  private up = new Vector3(0, 1, 0)
  private funnel = new Vector3()
  // Puffs asked for by the engine's beats (see beat); while they come, the
  // smoke follows them, otherwise it keeps its own steady trickle.
  private beats = 0
  private sinceBeat = 99

  constructor(world: World) {
    const material = new ShaderMaterial({
      uniforms: world,
      vertexShader: `
        varying vec3 vN;
        void main() {
          vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.);
        }`,
      fragmentShader:
        common +
        `
        varying vec3 vN;
        void main() {
          float day = smoothstep(.05, .5, uDay);
          // Two flat tones with a soft seam: lit cream, shaded cool blue-grey.
          float lit = smoothstep(-.1, .25, dot(normalize(vN), uLight));
          vec3 shade = mix(vec3(.16,.19,.27), vec3(.66,.72,.82), day);
          vec3 light = mix(vec3(.42,.46,.56), vec3(1.,.98,.93), day);
          gl_FragColor = vec4(mix(shade, light, lit), 1.);
        }`,
    })
    this.mesh = new InstancedMesh(new IcosahedronGeometry(1, 2), material, COUNT)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    for (let i = 0; i < COUNT; i++)
      this.puffs.push({ age: LIFE, size: 1, pos: new Vector3(), vel: new Vector3(), spin: 0 })
  }

  beat(_strength: number) {
    this.beats++
    this.sinceBeat = 0
  }

  update(vessel: Vessel, dt: number, visible: boolean) {
    this.mesh.visible = visible
    if (!visible) return
    const boost = vessel.boost
    // Puffs per second: a gentle trickle, many more under turbo; or exactly
    // one per engine beat while the engine sound drives it.
    this.sinceBeat += dt
    if (this.sinceBeat < 1.2) this.carry += this.beats
    else this.carry += dt * (0.9 + 0.6 * Math.abs(vessel.throttle) + 9 * boost)
    this.beats = 0
    vessel.local(this.funnel, TOY_FUNNEL.x, TOY_FUNNEL.y + 0.15, TOY_FUNNEL.z)
    while (this.carry >= 1) {
      this.carry -= 1
      const p = this.puffs[this.next]
      this.next = (this.next + 1) % COUNT
      p.age = 0
      p.size = 0.5 + 0.35 * boost + Math.random() * 0.15
      p.pos.copy(this.funnel)
      // Up out of the funnel, with a little scatter; the boat sails on, so
      // the trail streams out behind it by itself.
      p.vel.set((Math.random() - 0.5) * 0.5, 1.4 + 1.4 * boost + Math.random() * 0.4, (Math.random() - 0.5) * 0.5)
      p.spin = Math.random() * 6.28
    }
    let n = 0
    for (const p of this.puffs) {
      if (p.age >= LIFE) continue
      p.age += dt
      if (p.age >= LIFE) continue
      p.vel.y *= Math.exp(-0.9 * dt)
      p.pos.addScaledVector(p.vel, dt)
      const k = p.age / LIFE
      // Pop in, swell, then shrink away to nothing.
      const grow = Math.min(1, k / 0.12) * (1 + 1.6 * k) * (1 - Math.max(0, (k - 0.65) / 0.35) ** 2)
      const r = p.size * grow
      this.q.setFromAxisAngle(this.up, p.spin + k)
      this.matrix.compose(p.pos, this.q, this.s.set(r, r * 0.9, r))
      this.mesh.setMatrixAt(n++, this.matrix)
    }
    this.mesh.count = n
    this.mesh.instanceMatrix.needsUpdate = true
  }
}
