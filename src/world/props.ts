import { BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, Vector3 } from 'three'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import common from '../render/common.glsl?raw'
import type { World } from '../render/world.ts'
import { randomStream } from '../simulation/math.ts'
import type { Archipelago, Isle } from './archipelago.ts'
import { type PropKind, placeIsland } from './placement.ts'
import { shadowChunk, type ShadowUniforms } from './island.ts'
import { Foliage } from './foliage.ts'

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
  rock: ['Rock_1', 'Rock_2', 'Rock_3', 'Rock_4', 'Rock_5', 'Rock_6', 'Rock_7'],
  mossy: ['Rock_Moss_1', 'Rock_Moss_3'],
}

// Instanced; leaves sway in the wind by their per-vertex weight, phased by
// where the plant stands so neighbours do not move in step.
const vertex = `
attribute vec3 color;
attribute float sway;
uniform float uTime, uStorm;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vColor;
varying float vLeaf;
void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = modelMatrix * instanceMatrix;
#endif
  vec4 world = m * vec4(position, 1.);
  // Wind, after the Tidebound sway: the phase runs through world space so a
  // ripple travels along each leaf, with a little lift; weight grows to the
  // tip (sway is in model units, so scale it with the instance).
  float s = sin(world.x * .26 + world.z * .13 + uTime * 2.2) + .45 * sin(uTime * 4.2 + world.z * .4);
  world.xyz += vec3(1., .36, .23) * s * sway * length(m[0].xyz) * (.8 + 1.4 * uStorm);
  vLeaf = step(.0001, sway);
  vPos = world.xyz;
  vNormal = normalize(mat3(m) * normal);
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * world;
}`

const fragment = shadowChunk + `
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vColor;
varying float vLeaf;
void main() {
  // Leaves are single sheets drawn from both sides.
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1. : -1.);
  vec3 eye = cameraPosition - vPos;
  float dist = length(eye);
  eye /= dist;
  // Night: a dark silhouette, lit by the moon, lightning and searchlight.
  float moon = sat(dot(n, uLight)) * .22 + .05;
  vec3 night = vColor * .18 * (moon + whiteFlash * uFlash * 2.4);
  night += vColor * .18 * searchColor * searchlight(vPos) * 6.;
  float shadow = dayK() > 0. ? sunShadow(vPos, n, .35) : 1.;
  vec3 color = mix(night, dayLitShadow(vColor, n, mix(.4, .9, shadow), .06 + .94 * shadow), dayK());
  // Sun shining through a leaf from behind lights it up.
  color += vLeaf * vColor * sunTint() * .46 * max(0., -dot(n, uSunDir)) * shadow * dayK();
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
  const creased = toCreasedNormals(merged, (55 * Math.PI) / 180)
  creased.setAttribute('sway', new BufferAttribute(new Float32Array(creased.attributes.position.count), 1))
  return creased
}

// Placeholder looks for the procedural kinds, a few variants each, built at
// unit size and posed by their instance matrix (see docs/asset-spec.md).
const PALM_LEANS = [0.08, 0.16, 0.24, 0.32, 0.4, 0.48]
function proceduralVariants() {
  const rand = randomStream(4242)
  const build = (draw: (f: Foliage) => void) => {
    const f = new Foliage(rand)
    draw(f)
    return f.geometry()
  }
  return {
    palm: PALM_LEANS.map((lean) => build((f) => f.palm([0, 0, 0], 1, 0, lean))),
    tree: [0.29, 0.33, 0.36, 0.39].map((s) => build((f) => f.tree([0, 0, 0], 1, s))),
    bush: Array.from({ length: 6 }, () => build((f) => f.bush([0, 0, 0], 1))),
    flowers: Array.from({ length: 4 }, () =>
      build((f) => {
        for (let j = 0; j < 5; j++) f.flower([(rand() - 0.5) * 2.5, 0, (rand() - 0.5) * 2.5], 1 + rand() * 1.6)
      }),
    ),
  }
}

export async function loadIslandProps(archipelago: Archipelago, world: World, groundAt: (isle: Isle, x: number, z: number) => number, shadows: readonly ShadowUniforms[]) {
  const base = `${import.meta.env.BASE_URL}models/nature/`
  const variants: Record<PropKind, BufferGeometry[]> = {
    rock: await Promise.all(names.rock.map((n) => loadModel(base, n))),
    mossy: await Promise.all(names.mossy.map((n) => loadModel(base, n))),
    ...proceduralVariants(),
  }
  const meshes: (Group | undefined)[] = []
  const group = new Group()
  const windAngle = Math.atan2(-archipelago.leeZ, -archipelago.leeX)
  const m = new Matrix4(),
    q = new Quaternion(),
    s = new Vector3(),
    p = new Vector3(),
    up = new Vector3(0, 1, 0)
  archipelago.isles.forEach((isle, index) => {
    const list = placeIsland(isle, randomStream(7001 + index * 131), (x, z) => groundAt(isle, x, z), windAngle)
    const material = new ShaderMaterial({
      uniforms: { ...world, ...shadows[index] },
      vertexShader: vertex,
      fragmentShader: common + fragment,
      side: DoubleSide,
    })
    // One instanced mesh per kind and variant.
    const buckets = new Map<BufferGeometry, Matrix4[]>()
    for (const it of list) {
      const options = variants[it.kind]
      let geometry = options[Math.min(options.length - 1, Math.floor(it.variant * options.length))]
      if (it.kind === 'palm') {
        let best = 0
        for (let i = 1; i < PALM_LEANS.length; i++) if (Math.abs(PALM_LEANS[i] - it.lean) < Math.abs(PALM_LEANS[best] - it.lean)) best = i
        geometry = options[best]
      }
      q.setFromAxisAngle(up, it.yaw)
      m.compose(p.set(it.x, it.y, it.z), q, s.setScalar(it.scale))
      const bucket = buckets.get(geometry) ?? []
      bucket.push(m.clone())
      buckets.set(geometry, bucket)
    }
    const isleGroup = new Group()
    for (const [geometry, matrices] of buckets) {
      const mesh = new InstancedMesh(geometry, material, matrices.length)
      matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
      mesh.computeBoundingSphere()
      isleGroup.add(mesh)
    }
    group.add(isleGroup)
    meshes[index] = isleGroup.children.length ? isleGroup : undefined
  })
  return { group, meshes }
}
