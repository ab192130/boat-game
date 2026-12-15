import {
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Euler,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import common from '../render/common.glsl?raw'
import type { World } from '../render/world.ts'
import type { Isle } from './archipelago.ts'
import { shoreFactor } from './archipelago.ts'

// Small life for the toy world: painted buoys bobbing off the islands. Flat two-tone colours from vertex colours, in the
// same painted style as the smoke.

function paint(g: BufferGeometry, rgb: [number, number, number]) {
  const g2 = g.index ? g.toNonIndexed() : g
  const n = g2.getAttribute('position').count
  const c = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) c.set(rgb, i * 3)
  g2.setAttribute('color', new BufferAttribute(c, 3))
  g2.deleteAttribute('uv')
  return g2
}

function toonMaterial(world: World) {
  return new ShaderMaterial({
    uniforms: world,
    vertexShader: `
      attribute vec3 color;
      varying vec3 vN, vC;
      void main() {
        vC = color;
        vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.);
      }`,
    fragmentShader:
      common +
      `
      varying vec3 vN, vC;
      void main() {
        float day = smoothstep(.05, .5, uDay);
        float lit = smoothstep(-.05, .2, dot(normalize(vN), uLight));
        // Lit side in the paint colour, shade side cooler and darker.
        vec3 shade = vC * vec3(.55, .62, .78);
        vec3 c = mix(shade, vC, lit) * mix(.3, 1., day);
        gl_FragColor = vec4(c, 1.);
      }`,
  })
}

const RED: [number, number, number] = [0.78, 0.2, 0.14]
const CREAM: [number, number, number] = [0.95, 0.9, 0.78]
const DARK: [number, number, number] = [0.25, 0.22, 0.2]

function buoyGeometry() {
  const parts = [
    paint(new CylinderGeometry(0.75, 0.9, 0.7, 14).translate(0, 0.15, 0), RED),
    paint(new CylinderGeometry(0.78, 0.78, 0.18, 14).translate(0, 0.55, 0), CREAM),
    paint(new ConeGeometry(0.5, 1.3, 10).translate(0, 1.25, 0), RED),
    paint(new CylinderGeometry(0.06, 0.06, 0.5, 6).translate(0, 2.05, 0), DARK),
    paint(new SphereGeometry(0.22, 10, 8).translate(0, 2.35, 0), RED),
  ]
  return mergeGeometries(parts)!
}

interface Buoy {
  x: number
  z: number
  phase: number
}
export class HarbourLife {
  readonly group = new Group()
  private buoys: Buoy[] = []
  private buoyMesh: InstancedMesh
  private m = new Matrix4()
  private q = new Quaternion()
  private e = new Euler()
  private p = new Vector3()
  private s = new Vector3(1, 1, 1)

  constructor(world: World, isles: readonly Isle[]) {
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (const isle of isles) {
      // A ring of channel buoys a little way off each shore.
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + rand() * 0.5
        const d = isle.radius * shoreFactor(isle, a) + 35 + rand() * 25
        this.buoys.push({ x: isle.x + Math.cos(a) * d, z: isle.z + Math.sin(a) * d, phase: rand() * 6.28 })
      }
    }
    const material = toonMaterial(world)
    this.buoyMesh = new InstancedMesh(buoyGeometry(), material, this.buoys.length)
    this.buoyMesh.frustumCulled = false
    this.group.add(this.buoyMesh)
  }

  update(time: number, height: (x: number, z: number) => number, visible: boolean) {
    this.group.visible = visible
    if (!visible) return
    for (const [i, b] of this.buoys.entries()) {
      const y = height(b.x, b.z)
      this.e.set(Math.sin(time * 1.1 + b.phase) * 0.12, 0, Math.cos(time * 0.9 + b.phase) * 0.12)
      this.q.setFromEuler(this.e)
      this.m.compose(this.p.set(b.x, y - 0.25, b.z), this.q, this.s.set(1.5, 1.5, 1.5))
      this.buoyMesh.setMatrixAt(i, this.m)
    }
    this.buoyMesh.instanceMatrix.needsUpdate = true
  }
}
