import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, Quaternion, ShaderMaterial, Vector3 } from 'three'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import common from '../render/common.glsl?raw'
import type { World } from '../render/world.ts'
import { randomStream, TAU } from '../simulation/math.ts'
import { type Archipelago, type Isle, shoreFactor } from './archipelago.ts'
import { shadowChunk, type ShadowUniforms } from './island.ts'

// Island dressing from Quaternius' CC0 "Ultimate Nature Pack" (see
// public/models/nature/LICENSE-Quaternius.txt). The models' own material
// colours are dark linear Blender values; each material name is mapped to
// this palette instead and baked into a vertex colour, so the props share
// the toon daylight and night silhouette of the rest of the scene.
const palette: Record<string, [number, number, number]> = {
  Wood: [0.36, 0.24, 0.15],
  Green: [0.13, 0.3, 0.1],
  DarkGreen: [0.08, 0.2, 0.07],
  Leaves: [0.12, 0.26, 0.09],
  Coconuts: [0.35, 0.22, 0.12],
  Rock: [0.36, 0.34, 0.31],
}

const names = {
  palm: ['PalmTree_1', 'PalmTree_2', 'PalmTree_3', 'PalmTree_4'],
  rock: ['Rock_1', 'Rock_2', 'Rock_3', 'Rock_4', 'Rock_5', 'Rock_6', 'Rock_7'],
  mossy: ['Rock_Moss_1', 'Rock_Moss_3'],
  bush: ['Bush_1', 'Bush_2', 'Plant_1', 'Plant_2', 'Plant_3'],
}
type Kind = keyof typeof names

const vertex = `
attribute vec3 color;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.);
  vPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * world;
}`

const fragment = shadowChunk + `
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vColor;
void main() {
  vec3 n = normalize(vNormal);
  vec3 eye = cameraPosition - vPos;
  float dist = length(eye);
  eye /= dist;
  // Night: a dark silhouette, lit by the moon, lightning and searchlight.
  float moon = sat(dot(n, uLight)) * .22 + .05;
  vec3 night = vColor * .18 * (moon + whiteFlash * uFlash * 2.4);
  night += vColor * .18 * searchColor * searchlight(vPos) * 6.;
  float shadow = dayK() > 0. ? sunShadow(vPos, n, .35) : 1.;
  vec3 color = mix(night, dayLitShadow(vColor, n, mix(.4, .9, shadow), .06 + .94 * shadow), dayK());
  gl_FragColor = vec4(air(color, -eye, dist), 1.);
}`

async function loadModel(base: string, name: string): Promise<BufferGeometry> {
  const text = await fetch(`${base}${name}.obj`).then((r) => {
    if (!r.ok) throw new Error(`${name}: ${r.status}`)
    return r.text()
  })
  const parsed = new OBJLoader().parse(text)
  const parts: BufferGeometry[] = []
  parsed.traverse((child) => {
    const mesh = child as Mesh
    if (!mesh.isMesh) return
    const source = mesh.geometry as BufferGeometry
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    // OBJLoader splits multi-material meshes into groups.
    const groups = source.groups.length ? source.groups : [{ start: 0, count: source.attributes.position.count, materialIndex: 0 }]
    for (const g of groups) {
      const name = (materials[g.materialIndex ?? 0] as { name?: string })?.name ?? 'Rock'
      const rgb = palette[name] ?? palette.Rock
      const position = source.attributes.position.array.slice(g.start * 3, (g.start + g.count) * 3)
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(position as Float32Array, 3))
      const colors = new Float32Array(g.count * 3)
      for (let i = 0; i < g.count; i++) colors.set(rgb, i * 3)
      geometry.setAttribute('color', new BufferAttribute(colors, 3))
      parts.push(geometry)
    }
  })
  const merged = mergeGeometries(parts)!
  // Soften the 2019 low-poly facets: smooth shading across shallow creases,
  // keeping hard edges where faces meet at a sharp angle.
  return toCreasedNormals(merged, (55 * Math.PI) / 180)
}

export async function loadIslandProps(archipelago: Archipelago, world: World, groundAt: (isle: Isle, x: number, z: number) => number, shadows: readonly ShadowUniforms[]) {
  const base = `${import.meta.env.BASE_URL}models/nature/`
  const library = {} as Record<Kind, BufferGeometry[]>
  for (const kind of Object.keys(names) as Kind[])
    library[kind] = await Promise.all(names[kind].map((n) => loadModel(base, n)))
  const meshes: (Mesh | undefined)[] = []
  const group = new Group()
  const windX = -archipelago.leeX,
    windZ = -archipelago.leeZ
  archipelago.isles.forEach((isle, index) => {
    const rand = randomStream(7001 + index * 131)
    const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)]
    const parts: BufferGeometry[] = []
    const m = new Matrix4(),
      q = new Quaternion(),
      s = new Vector3(),
      p = new Vector3(),
      axis = new Vector3()
    const R = isle.radius
    // Polar position relative to the wind: angle 0 faces the storm.
    const windAngle = Math.atan2(windZ, windX)
    // r is a fraction of the island radius, measured along this bearing's
    // own coastline, so props follow the bays and headlands.
    const at = (angle: number, r: number) => {
      const a = windAngle + angle
      const d = r * shoreFactor(isle, a)
      return [isle.x + Math.cos(a) * d, isle.z + Math.sin(a) * d]
    }
    const place = (kind: Kind, x: number, z: number, scale: number, sink: number, lean = 0, leanToward?: [number, number]) => {
      const geometry = pick(library[kind]).clone()
      const y = groundAt(isle, x, z)
      q.setFromAxisAngle(axis.set(0, 1, 0), rand() * TAU)
      if (lean) {
        // Tilt outwards, away from the island centre (palms lean to the sea).
        const [tx, tz] = leanToward ?? [x - isle.x, z - isle.z]
        const len = Math.hypot(tx, tz) || 1
        const tilt = new Quaternion().setFromAxisAngle(axis.set(tz / len, 0, -tx / len), lean)
        q.premultiply(tilt)
      }
      p.set(x, y - sink * scale, z)
      s.setScalar(scale)
      m.compose(p, q, s)
      geometry.applyMatrix4(m)
      parts.push(geometry)
    }
    // Keep solid props inside the hull's collision circle (0.92 R).
    const inside = (r: number) => Math.min(r, R * 0.86)
    // 1. One dominant rock mass, off-centre on the windward side.
    const heroAngle = (rand() - 0.5) * 0.9
    const heroR = R * (0.45 + rand() * 0.15)
    for (let k = 0; k < 6; k++) {
      const [x, z] = at(heroAngle + (rand() - 0.5) * 0.35, inside(heroR + (rand() - 0.5) * R * 0.18))
      place(rand() < 0.3 ? 'mossy' : 'rock', x, z, R * (k === 0 ? 0.42 : 0.16 + rand() * 0.14), 0.2 + rand() * 0.12)
    }
    // 2. Two secondary groups to the sides.
    for (const side of [-1, 1]) {
      const angle = side * (1.1 + rand() * 0.6)
      const r = R * (0.55 + rand() * 0.2)
      for (let k = 0; k < 4; k++) {
        const [x, z] = at(angle + (rand() - 0.5) * 0.25, inside(r + (rand() - 0.5) * R * 0.12))
        place('rock', x, z, R * (k === 0 ? 0.16 : 0.06 + rand() * 0.05), 0.25 + rand() * 0.1)
      }
    }
    // 3. Small scattered stones along the shore.
    for (let k = 0; k < 10; k++) {
      const [x, z] = at(rand() * TAU, inside(R * (0.68 + rand() * 0.2)))
      place('rock', x, z, R * (0.01 + rand() * 0.015), 0.35)
    }
    // 4. Palm clumps on the sheltered side, where sand meets grass.
    const clumps = 2 + Math.floor(rand() * 2)
    for (let c = 0; c < clumps; c++) {
      const angle = Math.PI + (rand() - 0.5) * 2.2
      const r = R * (0.58 + rand() * 0.12)
      const count = 2 + Math.floor(rand() * 3)
      for (let k = 0; k < count; k++) {
        const [x, z] = at(angle + (rand() - 0.5) * 0.18, r + (rand() - 0.5) * R * 0.1)
        place('palm', x, z, 5 + rand() * 2.6, 0.02, 0.08 + rand() * 0.2)
        // Ground the trunk with undergrowth.
        for (let b = 0; b < 2; b++) {
          const [bx, bz] = [x + (rand() - 0.5) * 9, z + (rand() - 0.5) * 9]
          place('bush', bx, bz, 3 + rand() * 3, 0.15)
        }
      }
    }
    // 5. Undergrowth at the foot of the rock masses, thinning to the beach.
    for (let k = 0; k < 14; k++) {
      const [x, z] = at(heroAngle + (rand() - 0.5) * 1.6, R * (0.25 + rand() * 0.4))
      place('bush', x, z, 3 + rand() * 3, 0.15)
    }
    const merged = mergeGeometries(parts)
    if (!merged) return void meshes.push(undefined)
    const material = new ShaderMaterial({
      uniforms: { ...world, ...shadows[index] },
      vertexShader: vertex,
      fragmentShader: common + fragment,
    })
    const mesh = new Mesh(merged, material)
    group.add(mesh)
    meshes[index] = mesh
  })
  return { group, meshes }
}

