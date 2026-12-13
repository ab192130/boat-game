import {
  AdditiveBlending,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
  Vector3,
} from 'three'
import { randomStream, smooth, TAU } from '../simulation/math.ts'
import type { World } from '../render/world.ts'

type Point = [number, number, number]

// A spatial discharge path, subdivided perpendicular to its parent. Finer
// filaments carry less current and attenuate at their tips.
function channel(height: number, rand: () => number, strength: number) {
  const coords: number[] = [],
    side: number[] = [],
    brightness: number[] = [],
    indices: number[] = []
  function segment(a: Point, b: Point, depth: number, points: Point[]) {
    if (depth === 0) {
      points.push(b)
      return
    }
    const dx = b[0] - a[0],
      dy = b[1] - a[1]
    const shift = (rand() + rand() - 1) * 0.312
    const center: Point = [
      (a[0] + b[0]) * 0.5 - dy * shift,
      (a[1] + b[1]) * 0.5 + dx * shift,
      (a[2] + b[2]) * 0.5 + Math.hypot(dx, dy) * (rand() - 0.5) * 0.39,
    ]
    segment(a, center, depth - 1, points)
    segment(center, b, depth - 1, points)
  }
  function branch(a: Point, b: Point, size: number, depth: number, forks: number) {
    const line: Point[] = [a]
    segment(a, b, depth, line)
    const start = coords.length / 3
    for (let i = 0; i < line.length; i++) {
      const prev = line[Math.max(0, i - 1)],
        next = line[Math.min(i + 1, line.length - 1)]
      const dx = next[0] - prev[0],
        dy = next[1] - prev[1],
        t = i / (line.length - 1)
      const width = size * (depth >= 7 ? 1 : 1 - 0.68 * t)
      const norm = (0.58 + width * 1.75) / Math.max(0.00001, Math.hypot(dx, dy))
      for (const s of [-1, 1]) {
        coords.push(line[i][0] - s * dy * norm, line[i][1] + s * dx * norm, line[i][2])
        side.push(s)
        brightness.push(width * (0.83 + rand() * 0.35))
      }
      if (i > 0) {
        const k = start + (i - 1) * 2
        indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3)
      }
    }
    for (let k = 0; k < forks; k++) {
      const p = line[Math.floor((0.05 + rand() * 0.76) * (line.length - 1))]
      const sign = rand() < 0.5 ? -1 : 1
      const span = Math.hypot(b[1] - a[1], b[0] - a[0]) * (0.18 + rand() * 0.39)
      const q: Point = [
        p[0] + span * (0.19 + rand() * 0.97) * sign,
        p[1] - span * rand(),
        p[2] + span * (rand() - 0.5),
      ]
      branch(p, q, size * (0.18 + 0.29 * rand()), Math.max(3, depth - 2), depth >= 7 ? 3 : 0)
    }
  }
  const root: Point = [0, height, 0]
  const dst: Point = [(-0.43 + rand() * 0.83) * height, -12, 9 * rand()]
  branch(root, dst, strength, 7, 7)
  for (const s of [-1, 1]) {
    branch(root, [s * height * rand() * 0.81, height * (0.63 + rand() * 0.72), 11], 0.48, 6, 3)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(coords, 3))
  g.setAttribute('side', new Float32BufferAttribute(side, 1))
  g.setAttribute('intensity', new Float32BufferAttribute(brightness, 1))
  g.setIndex(indices)
  return g
}

function pulse(age: number) {
  if (age < 0 || age > 1.6) return 0
  const lead = 0.48 * smooth(0, 0.031, age) * (1 - smooth(0.043, 0.115, age))
  const strike = Math.max(0, age - 0.108)
  const glow = Math.exp(-4.25 * strike) * smooth(0.089, 0.117, age)
  const echo = 0.24 * smooth(0.305, 0.343, age) * Math.exp(-6.83 * Math.max(0, age - 0.343))
  return lead + glow + echo
}

export class Lightning {
  private next = 0.63
  private start = -5
  private readonly random
  private readonly weather
  private readonly world: World
  private readonly boltLight = { value: 0 }
  private readonly direction = new Vector3()
  private first = true
  private strength = 1
  private deepStrike = false
  private illuminate = false
  reveal = 0
  pressure = 0
  enabled: boolean
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  constructor(world: World, enabled = true, seed = 568) {
    this.random = randomStream(seed)
    this.weather = randomStream(seed ^ 0x73aa86f4)
    this.world = world
    this.enabled = enabled
    this.mesh = new Mesh(
      new BufferGeometry(),
      new ShaderMaterial({
        uniforms: { uCurrent: this.boltLight },
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        forceSinglePass: true,
        vertexShader: `
        attribute float side, intensity;
        varying float vSide,vPower;
        void main(){
          vSide=side;
          vPower=intensity;
          gl_Position=projectionMatrix * modelViewMatrix *vec4(position,1.);
        }`,
        fragmentShader: `
        uniform float uCurrent;
        varying float vSide,vPower;
        void main(){
          float glow=.11*exp(-4.*vSide*vSide)+2.43*exp(-50.*vSide*vSide);
          gl_FragColor=vec4(vec3(.735,.815,1.) * glow * uCurrent * vPower,1.);
        }`,
      }),
    )
    this.mesh.visible = false
    this.mesh.renderOrder = 1
    this.mesh.frustumCulled = false
  }

  // Debug: strike on the next update.
  strikeNow() {
    this.next = 0
  }

  // 0 = storm, 1 = fair day: no strikes under a clear sky.
  fair = 0
  update(elapsed: number, eye: Vector3, focus: Vector3, encounters = true) {
    let thunder = 0
    // Hold the next strike back while the weather is fair.
    if (this.fair > 0.5 && elapsed >= this.next) this.next = elapsed + 4
    if (!this.enabled) this.deepStrike = false
    if (!this.enabled || !encounters) this.illuminate = false
    if (elapsed >= this.next && this.enabled) {
      // Discharges belong to the weather. They know nothing about nearby
      // ruins or the camera heading, and often strike behind the viewer.
      const rand = this.weather
      const deep = (this.deepStrike = !this.first && rand() < 0.156)
      this.illuminate = deep && encounters
      const azimuth = this.first ? -0.248 : rand() * TAU
      const distance = deep ? 180 + rand() * 178 : this.first ? 726 : 456 + rand() * 519
      const height = (deep ? 0.34 : this.first ? 0.17 : 0.145 + rand() * 0.193) * distance
      this.mesh.position.set(
        focus.x + distance * Math.sin(azimuth),
        0,
        focus.z - distance * Math.cos(azimuth),
      )
      this.mesh.rotation.y = -azimuth
      this.mesh.geometry.dispose()
      this.mesh.geometry = channel(height, this.random, distance * 0.00193)
      this.strength = deep ? 2.24 : this.first ? 0.95 : 0.74 + rand() * 0.28
      this.first = false
      this.start = elapsed
      this.next = elapsed + (deep ? 9 : 5.2) + rand() * 7.7
      this.direction.copy(this.mesh.position)
      this.direction.y = height
      thunder = distance / 343
    }
    const age = elapsed - this.start
    this.reveal = this.illuminate ? smooth(0.015, 0.23, age) * (1 - smooth(1.8, 4.34, age)) : 0
    this.pressure = this.illuminate ? smooth(0, 0.35, age) * (1 - smooth(1.7, 5.4, age)) : 0
    const power = !this.enabled
      ? 0
      : this.deepStrike
        ? smooth(0, 0.055, age) * Math.exp(-2.94 * Math.max(0, age - 0.105))
        : pulse(age)
    if (power > 0) this.world.uBolt.value.copy(this.direction).sub(eye).normalize()
    else this.world.uBolt.value.copy(this.world.uLight.value)
    this.mesh.visible = power > 0.013
    this.world.uFlash.value = power * this.strength * 1.02
    this.boltLight.value = power * 12.4
    return thunder
  }
}
