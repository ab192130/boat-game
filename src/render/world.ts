import {
  BufferGeometry,
  Camera,
  ClampToEdgeWrapping,
  DataTexture,
  Float32BufferAttribute,
  Mesh,
  RepeatWrapping,
  ShaderMaterial,
  TextureLoader,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { TOY_LANTERN } from '../boat/toyBoat.ts'
import skyUrl from '../textures/sky.jpg'
import sprayUrl from '../textures/spray.jpg'
import foamUrl from '../textures/foam.jpg'
import steelUrl from '../textures/metal.jpg'
import type { Vessel } from '../simulation/vessel.ts'

export async function loadMaps() {
  const loader = new TextureLoader()
  const [sky, spray, foam, steel] = await Promise.all(
    [skyUrl, sprayUrl, foamUrl, steelUrl].map((url) => loader.loadAsync(url)),
  )
  sky.wrapS = sky.wrapT = ClampToEdgeWrapping
  for (const map of [foam, steel]) {
    map.wrapS = map.wrapT = RepeatWrapping
    map.anisotropy = 4
  }
  return { sky, spray, foam, steel }
}

export function worldUniforms(maps: Awaited<ReturnType<typeof loadMaps>>) {
  return {
    uTime: { value: 0 },
    uFlash: { value: 0 },
    uStorm: { value: 0 },
    uLight: { value: new Vector3(-0.18, 0.21, -1).normalize() },
    uBolt: { value: new Vector3() },
    uHull: { value: new Vector3() },
    uStern: { value: new Vector3() },
    uAxis: { value: new Vector4() },
    uWave: { value: new Vector4() },
    uRidge: { value: new Vector4() },
    uWhale: { value: null as Texture | null },
    uJellies: { value: null as Texture | null },
    uRuins: { value: null as Texture | null },
    uEncounter: { value: new Vector4() },
    uDeckL: { value: new Vector3() },
    uDeckR: { value: new Vector3() },
    uCabin: { value: new Vector3() },
    uSearch: { value: new Vector3() },
    uForward: { value: new Vector3() },
    uSky: { value: maps.sky },
    uSpray: { value: maps.spray },
    uFoam: { value: maps.foam },
    uSteel: { value: maps.steel },
    uSize: { value: new Vector2() },
    // Islands (x, z, radius, unused) and the direction the storm waves travel.
    uIsles: { value: [new Vector4(), new Vector4(), new Vector4(), new Vector4()] },
    // Sea stacks: x, z, waterline radius (0 = unused). See Archipelago.stacks.
    uStacks: { value: Array.from({ length: 32 }, () => new Vector4()) },
    uLee: { value: new Vector2(1, 0) },
    // Sun shafts (debug-tunable): strength, reach (per-step decay), how
    // painted they look (0 photographic, 1 stylised), tone bands, fan.
    // Direction towards the sun; moves with the daylight.
    uSunDir: { value: new Vector3(0.4, 0.3, -0.85).normalize() },
    uMoonDir: { value: new Vector3(-0.4, 0.3, 0.85).normalize() },
    // Toon foam (debug-tunable): how far foam lifts from the water colour
    // towards the sky colour, and how opaque each kind of foam is.
    uFoamLift: { value: 1 },
    uFoamCrest: { value: 1 },
    uFoamWake: { value: 0.45 },
    uFoamSurf: { value: 0.48 },
    uLineSize: { value: 3 },
    uLineCalm: { value: 0.8 },
    uLineReach: { value: 2000 },
    uLineClear: { value: 120 },
    uGrade: { value: 0.76 },
    // Toy-world palette: 0 = previous cobalt sea and grade, 1 = turquoise
    // storybook (debug panel slider, for comparison).
    uPalette: { value: 1 },
    uOutline: { value: 1.15 },
    uRayStrength: { value: 1 },
    uRayLength: { value: 0.9 },
    uRayStyle: { value: 0 },
    uRayBands: { value: 3 },
    uRayFan: { value: 0.5 },
    // Coastline per island: row i holds island i's shore-radius factor / 2 by angle.
    uShore: { value: new DataTexture(new Uint8Array(4 * 4).fill(128), 1, 4) as Texture },
    uShoreSdf: { value: new DataTexture(new Uint8Array(4).fill(255), 1, 1) as Texture },
    uLines: { value: new DataTexture(new Uint8Array(4), 1, 1) as Texture },
    // 0 through the night, rising to 1 at dawn.
    uDawn: { value: 0 },
    // Art direction switch: 0 realistic, 1 painterly toon (being migrated).
    uToon: { value: 1 },
    // Lookdev: 0 storm night, 1 clear day. Drives the toon palette only.
    uDay: { value: 0 },
    // Fair weather alone (1 calm, 0 storm), independent of the time of day.
    uFair: { value: 0 },
    // Clear sky (1 - cloud cover), set on its own, apart from the wind.
    uClear: { value: 0 },
    // Rain amount, from the cloud cover (see Weather.rain).
    uRain: { value: 1 },
  }
}
export type World = ReturnType<typeof worldUniforms>

export function placeLights(w: World, boat: Vessel) {
  const toy = w.uToon.value > 0.5
  w.uHull.value.copy(boat.position)
  w.uAxis.value.set(Math.cos(boat.heading), Math.sin(boat.heading), boat.speed, boat.impact)
  boat.local(w.uStern.value, 0, 0.93, 6.34)
  boat.local(w.uDeckL.value, -1.36, 2.62, 4.54)
  boat.local(w.uDeckR.value, 1.36, 2.62, 4.54)
  boat.local(w.uCabin.value, 0, 3.04, -0.71)
  if (toy) boat.local(w.uSearch.value, TOY_LANTERN.x, TOY_LANTERN.y, TOY_LANTERN.z)
  else boat.local(w.uSearch.value, 0, 4.501, -2.405)
  w.uForward.value.set(0, -0.227, -1).normalize().applyQuaternion(boat.attitude)
}

export const clipCamera = new Camera()
const screen = new BufferGeometry()
screen.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
export function fullScreen(fragment: string, uniforms: ShaderMaterial['uniforms']) {
  const mesh = new Mesh(
    screen,
    new ShaderMaterial({
      uniforms,
      depthWrite: false,
      depthTest: false,
      vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = position.xy * .5 + .5;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
      fragmentShader: 'varying vec2 vUv;\n' + fragment,
    }),
  )
  mesh.frustumCulled = false
  return mesh
}
