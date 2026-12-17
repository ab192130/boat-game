import {
  AdditiveBlending,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Float32BufferAttribute,
  BufferGeometry,
  DataTexture,
  type Texture,
  DepthTexture,
  Matrix4,
  MeshBasicMaterial,
  type Object3D,
  OrthographicCamera,
  type Scene,
  type WebGLRenderer,
  WebGLRenderTarget,
  LinearFilter,
  Mesh,
  RepeatWrapping,
  Points,
  ShaderMaterial,
  SphereGeometry,
} from 'three'
import common from '../render/common.glsl?raw'
import type { World } from '../render/world.ts'
import { TAU } from '../simulation/math.ts'
import { type Archipelago, type Isle, SHORE_SAMPLES, shoreFactor, shoreTable } from './archipelago.ts'

// Plain world-space vertex shader, shared by the tower and beacon mast.
const rockVertex = `
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.);
  vPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}`

// Sun shadows on each island come from a static shadow map: the sun and
// everything on the island stand still, so the map is rendered once, after
// the props load, from an orthographic camera looking down the sun.
export const SHADOW_SIZE = 2048
export const shadowChunk = `
uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowOn;
float sunShadow(vec3 p, vec3 n, float offset) {
  if (uShadowOn < .5) return 1.;
  // Grazing sun: push further off the surface to avoid stripes (acne).
  float ndl = sat(dot(n, daySunDir()));
  vec4 s = uShadowMatrix * vec4(p + n * (offset + 2. * (1. - ndl)), 1.);
  vec3 c = s.xyz / s.w * .5 + .5;
  if (c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1. || c.z > 1.) return 1.;
  // 3x3 PCF: crisp toon shadows with a slightly soft edge.
  float lit = 0.;
  float texel = 1.5 / ${SHADOW_SIZE}.;
  for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
      lit += step(c.z - .0012 - .004 * (1. - ndl), texture2D(uShadowMap, c.xy + vec2(float(x), float(y)) * texel).r);
  return lit / 9.;
}`

// The island ground. Its daylight colour (sand, dry sand, grass) is set per
// vertex on the CPU.
const groundVertex = `
attribute vec3 aDay;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vDay;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.);
  vPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vDay = aDay;
  gl_Position = projectionMatrix * viewMatrix * world;
}`

const groundFragment = common + shadowChunk + `
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(gHash(i), gHash(i + vec2(1., 0.)), f.x), mix(gHash(i + vec2(0., 1.)), gHash(i + 1.), f.x), f.y);
}
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vDay;
void main() {
  vec3 n = normalize(vNormal);
  vec3 eye = cameraPosition - vPos;
  float dist = length(eye);
  eye /= dist;
  // Night: a dark silhouette, lit by the moon, lightning and searchlight.
  float wet = 1. - smoothstep(0., 6., vPos.y);
  vec3 rock = mix(vec3(.05, .055, .052), vec3(.022, .026, .027), wet);
  float moon = sat(dot(n, uLight)) * .22 + .05;
  float bolt = sat(dot(n, normalize(uBolt))) * .9 + .25;
  vec3 color = rock * (moon + whiteFlash * uFlash * bolt * 3.2);
  float shadow = dayK() > 0. ? sunShadow(vPos, n, .15) : 1.;
  // Sand: a fine grain, and a darker wet band at the waterline that rises
  // and falls with the lapping water.
  vec3 day = vDay;
  float sandy = smoothstep(0., .06, vDay.r - vDay.g) * smoothstep(.25, .4, vDay.r);
  float grain = gNoise(vPos.xz * 2.3) * .6 + gNoise(vPos.xz * 9.) * .4;
  day *= mix(1., .9 + .2 * grain, sandy);
  float lap = .1 * sin(vPos.x * .13 + vPos.z * .09 + uTime * 1.1) + .05 * sin(vPos.x * .5 - uTime * 2.);
  day *= mix(1., .72 + .28 * smoothstep(.05, .7, vPos.y + lap), sandy);
  color = mix(color, dayLitShadow(day, n, mix(.38, 1., shadow), .02 + .98 * shadow), dayK());
  color += rock * searchColor * searchlight(vPos) * 6.;
  // A thin rim of surf at the waterline.
  float surf = (1. - smoothstep(0., 1.6, abs(vPos.y - .4))) * (.5 + .5 * sin(vPos.x * .3 + vPos.z * .27 + uTime * 1.3));
  color += mix(vec3(.06, .08, .09), vec3(.9), dayK()) * surf * (.4 + uFlash * 2.);
  gl_FragColor = vec4(air(color, -eye, dist), 1.);
}`

const towerFragment = `
varying vec3 vPos;
varying vec3 vNormal;
uniform float uBase;
void main() {
  vec3 n = normalize(vNormal);
  vec3 eye = cameraPosition - vPos;
  float dist = length(eye);
  eye /= dist;
  float band = step(.5, fract((vPos.y - uBase) / 7.));
  vec3 paint = mix(vec3(.55, .55, .52), vec3(.42, .06, .04), band);
  float light = sat(dot(n, uLight)) * .1 + .04 + whiteFlash.x * uFlash * 1.6;
  vec3 lit = mix(paint * light, dayLight(paint * 1.3, n, 1.), dayK());
  gl_FragColor = vec4(air(lit, -eye, dist), 1.);
}`

const beamVertex = `
varying float vAlong;
varying vec3 vPos;
varying vec3 vNormalW;
void main() {
  vAlong = uv.y;
  vNormalW = mat3(modelMatrix) * normal;
  vec4 world = modelMatrix * vec4(position, 1.);
  vPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`

const beamFragment = `
varying float vAlong;
varying vec3 vPos;
varying vec3 vNormalW;
void main() {
  // uv.y runs from the open end (0) to the lamp (1).
  float fade = pow(vAlong, 3.);
  float dist = length(cameraPosition - vPos);
  // Soft edges: the side of the cone seen edge-on is brightest, like a
  // shaft of light in rain; face-on it is thin.
  float edge = 1. - abs(dot(normalize(vNormalW), normalize(cameraPosition - vPos)));
  vec3 color = vec3(1., .86, .58) * fade * .11 * edge * edge * exp(-dist * .0012);
  gl_FragColor = vec4(color, 1.);
}`

const lampFragment = `
void main() { gl_FragColor = vec4(vec3(1., .9, .66) * 6., 1.); }`

// A light seen across the storm: a glow of constant screen size, so a lamp
// stays findable at a kilometre or two instead of shrinking below a pixel.
const glowVertex = `
uniform vec2 uSize;
uniform float uPixels;
varying float vFade;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.);
  float dist = length(cameraPosition - world.xyz);
  vFade = mix(1., .45, smoothstep(300., 2600., dist));
  gl_Position = projectionMatrix * viewMatrix * world;
  gl_PointSize = uPixels * uSize.y / 900.;
}`
const glowFragment = `
uniform vec3 uColor;
uniform float uOn;
varying float vFade;
void main() {
  float r = length(gl_PointCoord - .5) * 2.;
  float core = exp(-r * r * 18.);
  float halo = exp(-r * r * 3.) * .35;
  gl_FragColor = vec4(uColor * (core * 3. + halo) * uOn * vFade, 1.);
}`

export function makeGlow(world: World, color: [number, number, number], pixels: number) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3))
  const material = new ShaderMaterial({
    uniforms: {
      uSize: world.uSize,
      uPixels: { value: pixels },
      uColor: { value: color },
      uOn: { value: 1 },
    },
    vertexShader: glowVertex,
    fragmentShader: glowFragment,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  })
  const points = new Points(geometry, material)
  points.frustumCulled = false
  return { points, material }
}

// A tropical island: a low sand flat with a broad grassy knoll (the tower
// or beacon stands on it) and a shoulder towards the storm under the rock
// masses. The beach is wide on the sheltered side and narrow, rocky, on
// the windward one. Character comes from the props in props.ts.
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
// Small 2D value noise, 0..1, for breaking up colour borders.
function hash(x: number, z: number) {
  const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453
  return h - Math.floor(h)
}
function noise(x: number, z: number) {
  const ix = Math.floor(x),
    iz = Math.floor(z)
  const fx = x - ix,
    fz = z - iz
  const ux = fx * fx * (3 - 2 * fx),
    uz = fz * fz * (3 - 2 * fz)
  const a = hash(ix, iz),
    b = hash(ix + 1, iz),
    c = hash(ix, iz + 1),
    d = hash(ix + 1, iz + 1)
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}
let windX = -1,
  windZ = 0
// How sheltered a direction from the island centre is: 0 windward, 1 lee.
function leeward(dx: number, dz: number) {
  const len = Math.hypot(dx, dz) || 1
  return 0.5 - 0.5 * ((dx * windX + dz * windZ) / len)
}
// Where the beach begins, as a fraction of the shore radius.
function beachStart(isle: Isle, dx: number, dz: number) {
  const n = noise(isle.x * 0.01 + Math.atan2(dz, dx) * 2.2, isle.z * 0.01)
  return 0.86 - 0.2 * smoothstep(0.25, 0.85, leeward(dx, dz)) + (n - 0.5) * 0.06
}
// True on the open sand, past the grass edge (see groundColour).
export function isSand(isle: Isle, x: number, z: number) {
  const dx = x - isle.x,
    dz = z - isle.z
  const u = Math.hypot(dx, dz) / (isle.radius * shoreFactor(isle, Math.atan2(dz, dx)))
  return u > beachStart(isle, dx, dz) + 0.03
}
export function islandHeight(isle: Isle, x: number, z: number) {
  const dx = x - isle.x,
    dz = z - isle.z
  const u = Math.hypot(dx, dz) / (isle.radius * shoreFactor(isle, Math.atan2(dz, dx)))
  const knoll = Math.min(9, isle.height * 0.2) * Math.exp(-((u / 0.42) ** 2))
  const wx = dx / isle.radius - windX * 0.5,
    wz = dz / isle.radius - windZ * 0.5
  const shoulder = isle.height * 0.12 * Math.exp(-(wx * wx + wz * wz) / 0.09)
  // Gentle undulation so the grass is not a perfect dome.
  const roll = (noise(x * 0.025, z * 0.025) - 0.5) * 2.4
  const land = 1.4 + knoll + shoulder + roll * (1 - smoothstep(0.5, 0.8, u))
  const beach = smoothstep(beachStart(isle, dx, dz), 0.95, u)
  return land * (1 - beach) + (1.4 - smoothstep(0.85, 1.12, u) * 6) * beach
}

// Daylight albedo of the ground: sand, dry sand, sparse grass, grass. The
// border wanders with noise and passes through a dry, sparse band, so it
// never reads as a ruled line.
// Warm golden sand in two tones laid in soft wavy bands (after Tidebound).
const SAND_A = [0.66, 0.47, 0.2],
  SAND_B = [0.72, 0.62, 0.38],
  WET = [0.42, 0.31, 0.17],
  DRY = [0.52, 0.45, 0.24],
  SPARSE = [0.2, 0.32, 0.07],
  GRASS = [0.06, 0.24, 0.04],
  DEEP = [0.035, 0.15, 0.03]
function mix3(a: number[], b: number[], t: number) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}
function groundColour(isle: Isle, x: number, y: number, z: number) {
  const dx = x - isle.x,
    dz = z - isle.z
  const u = Math.hypot(dx, dz) / (isle.radius * shoreFactor(isle, Math.atan2(dz, dx)))
  const edge = beachStart(isle, dx, dz) - 0.02
  const wander = (noise(x * 0.035, z * 0.035) - 0.5) * 0.18 + (noise(x * 0.12, z * 0.12) - 0.5) * 0.07
  const g = 1 - smoothstep(edge - 0.15, edge + 0.06, u + wander)
  const band = 0.49 + 0.24 * Math.sin(x * 0.48 + z * 0.12) + 0.24 * Math.sin(z * 0.62)
  let c = mix3(mix3(SAND_A, SAND_B, band), DRY, smoothstep(0, 0.3, g))
  c = mix3(c, SPARSE, smoothstep(0.25, 0.6, g))
  c = mix3(c, GRASS, smoothstep(0.55, 0.9, g))
  c = mix3(c, DEEP, smoothstep(0.85, 1, g) * noise(x * 0.06 + 7, z * 0.06))
  // Wet sand at the waterline.
  c = mix3(c, WET, 1 - smoothstep(0.6, 1.8, y))
  return c
}

// Coastline tables as a texture for the sea shader (row per island).
export function shoreTexture(isles: readonly Isle[]) {
  const data = new Uint8Array(SHORE_SAMPLES * 4 * 4)
  isles.forEach((isle, row) => {
    const table = shoreTable(isle)
    for (let j = 0; j < SHORE_SAMPLES; j++) {
      const v = Math.round(Math.min(1, table[j] / 2) * 255)
      data.set([v, v, v, 255], (row * SHORE_SAMPLES + j) * 4)
    }
  })
  const texture = new DataTexture(data, SHORE_SAMPLES, 4)
  texture.wrapS = RepeatWrapping
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

// A true distance field to each coastline, baked once for the sea shader.
// The polar shore table only gives the radial gap to the coast, which bends
// shallows and surf into crude rings round bays and headlands; this field is
// the real nearest distance, blurred so its contours read as soft water.
// Four tiles side by side, one per island; each tile spans the island's
// shoreExtent() in every direction. Encoded as (d + SDF_NEAR) / SDF_RANGE.
export const SDF_TILE = 256
export const SDF_NEAR = 40
export const SDF_RANGE = 280
// Keep in sync with sdfExtent() in surface.frag.glsl.
export const shoreExtent = (isle: Isle) => isle.radius * 1.6 + 200

export function shoreDistanceTexture(isles: readonly Isle[]) {
  const n = SDF_TILE
  const data = new Uint8Array(n * 4 * n * 4)
  isles.forEach((isle, tile) => {
    if (tile >= 4) return
    const extent = shoreExtent(isle)
    // Coastline as a closed polyline, matching isleShore()'s .92 factor.
    const coast: number[] = []
    const steps = 360
    for (let j = 0; j < steps; j++) {
      const a = ((j + 0.5) / steps - 0.5) * TAU
      const r = isle.radius * shoreFactor(isle, a) * 0.92
      coast.push(Math.cos(a) * r, Math.sin(a) * r)
    }
    const field = new Float32Array(n * n)
    for (let py = 0; py < n; py++) {
      for (let px = 0; px < n; px++) {
        const x = ((px + 0.5) / n - 0.5) * 2 * extent
        const y = ((py + 0.5) / n - 0.5) * 2 * extent
        let best = Infinity
        for (let j = 0; j < steps; j++) {
          const ax = coast[j * 2],
            ay = coast[j * 2 + 1]
          const k = ((j + 1) % steps) * 2
          const bx = coast[k] - ax,
            by = coast[k + 1] - ay
          const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by)))
          const dx = x - ax - bx * t,
            dy = y - ay - by * t
          const d = dx * dx + dy * dy
          if (d < best) best = d
        }
        const inside = Math.hypot(x, y) < isle.radius * shoreFactor(isle, Math.atan2(y, x)) * 0.92
        field[py * n + px] = inside ? -Math.sqrt(best) : Math.sqrt(best)
      }
    }
    // Two box-blur passes soften the contours without moving the coast much.
    const tmp = new Float32Array(n * n)
    for (let pass = 0; pass < 2; pass++) {
      for (let py = 0; py < n; py++)
        for (let px = 0; px < n; px++) {
          let sum = 0
          for (let k = -2; k <= 2; k++) sum += field[py * n + Math.min(n - 1, Math.max(0, px + k))]
          tmp[py * n + px] = sum / 5
        }
      for (let py = 0; py < n; py++)
        for (let px = 0; px < n; px++) {
          let sum = 0
          for (let k = -2; k <= 2; k++) sum += tmp[Math.min(n - 1, Math.max(0, py + k)) * n + px]
          field[py * n + px] = sum / 5
        }
    }
    for (let py = 0; py < n; py++)
      for (let px = 0; px < n; px++) {
        const v = Math.round(Math.min(1, Math.max(0, (field[py * n + px] + SDF_NEAR) / SDF_RANGE)) * 255)
        const o = (py * n * 4 + tile * n + px) * 4
        data[o] = data[o + 1] = data[o + 2] = v
        data[o + 3] = 255
      }
  })
  const texture = new DataTexture(data, n * 4, n)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

function groundGeometry(isle: Isle): BufferGeometry {
  const rings = 96,
    segments = 256
  const positions: number[] = []
  const colours: number[] = []
  const indices: number[] = []
  for (let j = 0; j <= rings; j++) {
    const u = (j / rings) ** 0.85 * 1.12
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * TAU
      const r = u * isle.radius * shoreFactor(isle, a)
      const x = isle.x + Math.cos(a) * r,
        z = isle.z + Math.sin(a) * r
      const y = islandHeight(isle, x, z)
      positions.push(x - isle.x, y, z - isle.z)
      colours.push(...groundColour(isle, x, y, z))
    }
  }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < segments; i++) {
      const a = j * segments + i,
        b = j * segments + ((i + 1) % segments),
        c = a + segments,
        d = b + segments
      indices.push(a, b, c, b, d, c)
    }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aDay', new Float32BufferAttribute(colours, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export const SHADOW_LAYER = 5
export interface ShadowUniforms {
  uShadowMap: { value: Texture | null }
  uShadowMatrix: { value: Matrix4 }
  uShadowOn: { value: number }
}

export function makeIslands(archipelago: Archipelago, world: World) {
  const group = new Group()
  const beams: Group[] = []
  const beacons: ShaderMaterial[] = []
  const shadows: ShadowUniforms[] = []
  const casters: Object3D[][] = []
  windX = -archipelago.leeX
  windZ = -archipelago.leeZ
  archipelago.isles.forEach((isle) => {
    const shadow: ShadowUniforms = {
      uShadowMap: { value: null },
      uShadowMatrix: { value: new Matrix4() },
      uShadowOn: { value: 0 },
    }
    shadows.push(shadow)
    const cast: Object3D[] = []
    casters.push(cast)
    const mesh = new Mesh(
      groundGeometry(isle),
      new ShaderMaterial({
        uniforms: { ...world, ...shadow },
        vertexShader: groundVertex,
        fragmentShader: groundFragment,
      }),
    )
    mesh.position.set(isle.x, 0, isle.z)
    group.add(mesh)
    const floor = islandHeight(isle, isle.x, isle.z)
    if (isle.beacon) {
      // A thin mast with a green light: flashes once every three seconds.
      const mast = new Mesh(
        new CylinderGeometry(0.35, 0.5, 9, 8),
        new ShaderMaterial({
          uniforms: { ...world, uBase: { value: floor - 3 } },
          vertexShader: rockVertex,
          fragmentShader: common + towerFragment,
        }),
      )
      mast.position.set(isle.x, floor + 4, isle.z)
      group.add(mast)
      cast.push(mast)
      const glow = makeGlow(world, [0.25, 1, 0.45], 46)
      glow.points.position.set(isle.x, floor + 9, isle.z)
      group.add(glow.points)
      beacons.push(glow.material)
    }
    if (!isle.lighthouse) return
    // The landmark is drawn larger than life so it reads from the chase
    // camera and across the sea.
    const towerHeight = 46
    const base = floor - 1
    const tower = new Mesh(
      new CylinderGeometry(4.2, 6, towerHeight, 32),
      new ShaderMaterial({
        uniforms: { ...world, uBase: { value: base } },
        vertexShader: rockVertex,
        fragmentShader: common + towerFragment,
      }),
    )
    tower.position.set(isle.x, base + towerHeight / 2, isle.z)
    group.add(tower)
    cast.push(tower)
    const top = base + towerHeight + 2.6
    const lamp = new Mesh(new SphereGeometry(2.8, 16, 8), new ShaderMaterial({ fragmentShader: lampFragment }))
    lamp.position.set(isle.x, top, isle.z)
    group.add(lamp)
    const glow = makeGlow(world, [1, 0.86, 0.55], 64)
    glow.points.position.set(isle.x, top, isle.z)
    group.add(glow.points)
    // Two opposed beams sweep the sea: the landmark that leads home.
    const beam = new Group()
    const material = new ShaderMaterial({
      vertexShader: beamVertex,
      fragmentShader: beamFragment,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    })
    const length = 420
    for (const sign of [1, -1]) {
      const cone = new Mesh(new ConeGeometry(26, length, 32, 1, true), material)
      // Point the narrow end at the lamp and the open end outwards.
      cone.rotation.z = (sign * Math.PI) / 2
      cone.position.x = (sign * length) / 2
      beam.add(cone)
    }
    beam.position.set(isle.x, top, isle.z)
    // Aim slightly down towards the horizon.
    beam.rotation.z = -0.02
    group.add(beam)
    beams.push(beam)
  })
  // Render each island's casters once from the sun into a depth map.
  const targets: WebGLRenderTarget[] = []
  const bake = (renderer: WebGLRenderer, scene: Scene, props: readonly (Object3D | undefined)[]) => {
    const sun = world.uSunDir.value
    const blank = new MeshBasicMaterial({ side: DoubleSide })
    const previousTarget = renderer.getRenderTarget()
    const previousOverride = scene.overrideMaterial
    scene.overrideMaterial = blank
    scene.updateMatrixWorld()
    archipelago.isles.forEach((isle, i) => {
      const reach = isle.radius * 1.5
      const camera = new OrthographicCamera(-reach, reach, reach, -reach, 1, 900)
      camera.position.set(isle.x + sun.x * 450, sun.y * 450, isle.z + sun.z * 450)
      camera.lookAt(isle.x, 0, isle.z)
      camera.updateMatrixWorld()
      camera.layers.set(SHADOW_LAYER)
      // One target per island, reused when the sun moves and the map is re-rendered.
      let target = targets[i]
      if (!target) {
        target = targets[i] = new WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE)
        target.depthTexture = new DepthTexture(SHADOW_SIZE, SHADOW_SIZE)
      }
      const objects = [...casters[i], ...(props[i] ? [props[i]!] : [])]
      for (const o of objects) o.traverse((c) => c.layers.enable(SHADOW_LAYER))
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(scene, camera)
      for (const o of objects) o.traverse((c) => c.layers.disable(SHADOW_LAYER))
      const shadow = shadows[i]
      shadow.uShadowMap.value = target.depthTexture
      shadow.uShadowMatrix.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      shadow.uShadowOn.value = 1
    })
    scene.overrideMaterial = previousOverride
    renderer.setRenderTarget(previousTarget)
  }
  return {
    group,
    bake,
    shadows,
    update(time: number) {
      // One sweep every eight seconds; the rhythm identifies this light.
      for (const beam of beams) beam.rotation.y = (time / 8) * TAU
      // The shelter beacon: a steady low glow, so it can always be found,
      // with a bright green flash every three seconds as its signature.
      const phase = time % 3
      const on = 0.3 + 0.7 * (phase < 0.7 ? Math.sin((phase / 0.7) * Math.PI) : 0)
      for (const beacon of beacons) beacon.uniforms.uOn.value = on
    },
  }
}
