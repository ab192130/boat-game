import { BufferGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Quaternion, ShaderMaterial, Vector3 } from 'three'
import common from '../render/common.glsl?raw'
import type { World } from '../render/world.ts'
import { randomStream } from '../simulation/math.ts'
import type { Archipelago, Isle } from './archipelago.ts'
import { type PropKind, placeIsland } from './placement.ts'
import { isSand, shadowChunk, type ShadowUniforms } from './island.ts'
import { Foliage } from './foliage.ts'

// Island dressing: every kind is procedural placeholder art for now (see
// foliage.ts and docs/asset-spec.md), drawn instanced by kind and variant.
//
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
    driftwood: Array.from({ length: 3 }, () => build((f) => f.driftwood())),
    // Sized like the Quaternius rocks they replace: about 0.7 across and tall.
    rock: Array.from({ length: 7 }, () => build((f) => f.rock(0.35 * (0.85 + rand() * 0.3), 0.7 * (0.7 + rand() * 0.6), 0.3 * (0.85 + rand() * 0.3), false))),
    mossy: Array.from({ length: 4 }, () => build((f) => f.rock(0.35 * (0.85 + rand() * 0.3), 0.7 * (0.7 + rand() * 0.6), 0.3 * (0.85 + rand() * 0.3), true))),
    shells: Array.from({ length: 6 }, () => build((f) => f.shells(3))),
    // Sea stacks at height 1: bold, chunky toy rocks; the radius matches
    // Archipelago's 0.42 * height.
    stack: Array.from({ length: 6 }, () => build((f) => f.rock(0.4, 1, 0.37, true, true))),
    flowers: Array.from({ length: 4 }, () =>
      build((f) => {
        for (let j = 0; j < 5; j++) f.flower([(rand() - 0.5) * 2.5, 0, (rand() - 0.5) * 2.5], 1 + rand() * 1.6)
      }),
    ),
  }
}

export async function loadIslandProps(archipelago: Archipelago, world: World, groundAt: (isle: Isle, x: number, z: number) => number, shadows: readonly ShadowUniforms[]) {
  const variants: Record<PropKind, BufferGeometry[]> = proceduralVariants()
  const meshes: (Group | undefined)[] = []
  const group = new Group()
  const windAngle = Math.atan2(-archipelago.leeZ, -archipelago.leeX)
  const m = new Matrix4(),
    q = new Quaternion(),
    s = new Vector3(),
    p = new Vector3(),
    up = new Vector3(0, 1, 0)
  archipelago.isles.forEach((isle, index) => {
    const list = placeIsland(isle, randomStream(7001 + index * 131), (x, z) => groundAt(isle, x, z), windAngle, (x, z) => isSand(isle, x, z))
    // The sea stacks nearest this island join its group (and its shadow bake).
    const near = (sx: number, sz: number) =>
      archipelago.isles.reduce((best, o, i) => (Math.hypot(sx - o.x, sz - o.z) < Math.hypot(sx - archipelago.isles[best].x, sz - archipelago.isles[best].z) ? i : best), 0)
    archipelago.stacks.forEach((st, i) => {
      if (near(st.x, st.z) !== index) return
      list.push({ kind: 'stack', x: st.x, y: -0.15 * st.height, z: st.z, yaw: i * 2.39, scale: st.height, lean: 0, variant: (i * 0.618) % 1 })
    })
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
