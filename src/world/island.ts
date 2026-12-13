import {
  AdditiveBlending,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Float32BufferAttribute,
  BufferGeometry,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
} from 'three'
import common from '../render/common.glsl?raw'
import type { World } from '../render/world.ts'
import { randomStream, TAU } from '../simulation/math.ts'
import type { Archipelago, Isle } from './archipelago.ts'

// Dark rock that only reads as a silhouette, except in lightning, under the
// boat's searchlight and in the lighthouse's own glow.
const rockVertex = `
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.);
  vPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}`

const rockFragment = `
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 eye = cameraPosition - vPos;
  float dist = length(eye);
  eye /= dist;
  // Wet rock darkens towards the waterline; grass caps the slopes facing up.
  float wet = 1. - smoothstep(0., 6., vPos.y);
  vec3 rock = mix(vec3(.05, .055, .052), vec3(.022, .026, .027), wet);
  rock = mix(rock, vec3(.03, .045, .03), smoothstep(.72, .9, n.y) * smoothstep(8., 14., vPos.y));
  float moon = sat(dot(n, uLight)) * .22 + .05;
  float bolt = sat(dot(n, normalize(uBolt))) * .9 + .25;
  vec3 color = rock * (moon + whiteFlash * uFlash * bolt * 3.2);
  // Daylight: pale sand at the waterline, green slopes, warm grey rock.
  vec3 dayRock = mix(vec3(.2,.18,.16), vec3(.13,.12,.115), smoothstep(.3, .9, fract(vPos.y * .07 + vPos.x * .013)));
  dayRock = mix(dayRock, vec3(.05,.16,.06), smoothstep(.55, .8, n.y) * smoothstep(3., 7., vPos.y));
  dayRock = mix(dayRock, vec3(.55,.48,.36), 1. - smoothstep(1.2, 3.5, vPos.y));
  color = mix(color, dayLight(dayRock, n, 1.), dayK());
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

function rockGeometry(isle: Isle, seed: number): BufferGeometry {
  const geometry = new SphereGeometry(isle.radius, 72, 36)
  const rand = randomStream(seed)
  const waves = Array.from({ length: 6 }, () => ({
    k: 1 + Math.floor(rand() * 6),
    phase: rand() * TAU,
    amount: 0.04 + rand() * 0.08,
  }))
  const position = geometry.attributes.position
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    const angle = Math.atan2(z, x)
    let bump = 1
    for (const w of waves) bump += w.amount * Math.sin(w.k * angle + w.phase + y * 0.03 * w.k)
    // Broken rock: fine ridges and gullies on top of the large lobes.
    const rough =
      0.035 * Math.sin(angle * 23 + y * 0.21) +
      0.02 * Math.sin(angle * 41 - y * 0.37 + 1.3) +
      0.012 * Math.sin(x * 0.19 + z * 0.23)
    bump += rough
    // Steep cliffs at the shore and a rounded top; the lower half sinks.
    const f = Math.max(0, y / isle.radius)
    const up = y > 0 ? (f ** 0.55 * (1 - 0.35 * f)) / 0.65 * isle.height * 0.62 : y * 0.4
    const ledge = y > 0 ? Math.sin(angle * 17 + f * 9) * 1.4 * f : 0
    position.setXYZ(i, x * bump, up + ledge, z * bump)
  }
  geometry.computeVertexNormals()
  return geometry
}

export function makeIslands(archipelago: Archipelago, world: World) {
  const group = new Group()
  const beams: Group[] = []
  const beacons: ShaderMaterial[] = []
  const rock = new ShaderMaterial({
    uniforms: world,
    vertexShader: rockVertex,
    fragmentShader: common + rockFragment,
  })
  archipelago.isles.forEach((isle, i) => {
    const mesh = new Mesh(rockGeometry(isle, 9137 + i * 101), rock)
    mesh.position.set(isle.x, 0, isle.z)
    group.add(mesh)
    if (isle.beacon) {
      // A thin mast with a green light: flashes once every three seconds.
      const mast = new Mesh(
        new CylinderGeometry(0.35, 0.5, 9, 8),
        new ShaderMaterial({
          uniforms: { ...world, uBase: { value: isle.height - 3 } },
          vertexShader: rockVertex,
          fragmentShader: common + towerFragment,
        }),
      )
      mast.position.set(isle.x, isle.height + 1.5, isle.z)
      group.add(mast)
      const glow = makeGlow(world, [0.25, 1, 0.45], 46)
      glow.points.position.set(isle.x, isle.height + 6.5, isle.z)
      group.add(glow.points)
      beacons.push(glow.material)
    }
    if (!isle.lighthouse) return
    const towerHeight = 24
    const base = isle.height - 2
    const tower = new Mesh(
      new CylinderGeometry(2.6, 3.6, towerHeight, 24),
      new ShaderMaterial({
        uniforms: { ...world, uBase: { value: base } },
        vertexShader: rockVertex,
        fragmentShader: common + towerFragment,
      }),
    )
    tower.position.set(isle.x, base + towerHeight / 2, isle.z)
    group.add(tower)
    const top = base + towerHeight + 1.5
    const lamp = new Mesh(new SphereGeometry(1.6, 16, 8), new ShaderMaterial({ fragmentShader: lampFragment }))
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
  return {
    group,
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
