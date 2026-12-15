import {
  BackSide,
  Box3,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { Vessel } from '../simulation/vessel.ts'
import type { World } from '../render/world.ts'
import common from '../render/common.glsl?raw'
import { Yard, type Finish, type Pt } from './yard.ts'

// Wood tones. Second value: grain strength. Third: emission.
const pine: Finish = [0xc9a47c, 1, 0]
const plank: Finish = [0xb48c62, 1, 0]
const darkWood: Finish = [0x7e5a3a, 1, 0]
const deckWood: Finish = [0xa98058, 1, 0]
const tyre: Finish = [0x222428, 0, 0]
const rope: Finish = [0x9a7a52, 0, 0]
const glass: Finish = [0x5f7f96, 0, 0]

// Where the toy's lantern sits, in boat space. The searchlight shines from
// here in the toon style; set once the model has loaded and its cabin roof
// has been found.
export const TOY_LANTERN = new Vector3(0, 3.95, -1.6)
// Top of the funnel, in boat space (set from the model like the lantern).
export const TOY_FUNNEL = new Vector3(0, 4.7, 1.6)

// The toy tug's hull, from the blueprint: short and fat (beam ~0.4 of the
// length), a pointed bow whose sheer sweeps up, a blunt rounded stern, and a
// barrel section. Boat space: bow towards -Z, +X starboard, waterline y 0.
// Yaw that turns the generated model's bow to -Z (checked by eye).
const MODEL_YAW = Math.PI / 2
export const TOY_BOW = -5.6
export const TOY_STERN = 5.4
const halfBeam = (z: number) => {
  const u = z < 0 ? -z / -TOY_BOW : z / TOY_STERN
  return z < 0 ? 2.25 * Math.max(0, 1 - u ** 2.1) ** 0.62 : 2.25 * Math.max(0, 1 - u ** 3.2) ** 0.42
}
const rimHeight = (z: number) =>
  1.55 + 0.75 * Math.max(-z / -TOY_BOW, 0) ** 2.2 + 0.18 * Math.max(z / TOY_STERN, 0) ** 2
const keelDepth = (z: number) =>
  -1.35 + 1.15 * Math.max(-z / -TOY_BOW, 0) ** 2.6 + 0.75 * Math.max(z / TOY_STERN, 0) ** 3.5
// Section from rim (t 0) to keel (t 1): near-upright sides rolling into a
// round bilge. Pairs of [width fraction, t].
export const TOY_PROFILE: readonly (readonly [number, number])[] = [
  0, 0.12, 0.25, 0.38, 0.5, 0.62, 0.72, 0.81, 0.88, 0.94, 0.98, 1,
].map((t) => [Math.max(0, 1 - t ** 2.6) ** 0.55, t] as const)
export const toyHullPoint = (s: number, z: number, w: number, t: number): Pt => [
  s * halfBeam(z) * w,
  rimHeight(z) + (keelDepth(z) - rimHeight(z)) * t,
  z,
]

export function makeToyBoat(world: World) {
  const y = new Yard()
  const stations = Array.from({ length: 41 }, (_, i) => TOY_BOW + 0.002 + i * ((TOY_STERN - TOY_BOW - 0.004) / 40))
  for (const s of [-1, 1]) {
    let prev = stations.map((z) => toyHullPoint(s, z, 1, 0))
    for (let j = 1; j < TOY_PROFILE.length; j++) {
      const [w, t] = TOY_PROFILE[j]
      const next = stations.map((z) => toyHullPoint(s, z, w, t))
      // Alternating plank tones give the strakes of the blueprint.
      y.panel(prev, next, j % 2 ? pine : plank, s === 1)
      prev = next
    }
    // Inner wall of the tub, rim down to the deck.
    const rim = stations.map((z) => toyHullPoint(s, z, 0.93, 0))
    const foot = rim.map((p) => [p[0], 1.05, p[2]] as Pt)
    y.panel(rim, foot, plank, s !== 1)
  }
  const deckL = stations.map((z) => [toyHullPoint(-1, z, 0.93, 0)[0], 1.05, z] as Pt)
  const deckR = stations.map((z) => [toyHullPoint(1, z, 0.93, 0)[0], 1.05, z] as Pt)
  y.panel(deckL, deckR, deckWood, true)
  // Fat rounded gunwale.
  const rimPath: Pt[] = []
  for (const z of stations) rimPath.push(toyHullPoint(1, z, 0.965, 0))
  for (const z of [...stations].reverse()) rimPath.push(toyHullPoint(-1, z, 0.965, 0))
  y.wire(rimPath, 0.14, pine, rimPath.length * 2, true, 10)
  // Stem post up the bow, and a little bollard at the bow tip.
  y.rod([0, rimHeight(TOY_BOW + 0.3) + 0.1, TOY_BOW + 0.25], [0, -0.3, TOY_BOW + 0.55], 0.16, plank, 0.16, 10)
  y.rod([0, 1.05, -4.2], [0, 1.7, -4.2], 0.2, darkWood, 0.2, 14)

  // Low hatch block ahead of the cabin.
  y.box([0, 1.4, -2.55], [1.9, 0.7, 1.2], pine, 0.12)
  // Cabin: tall block, rectangular front window, round porthole each side,
  // overhanging roof slab.
  y.box([0, 2.3, -0.9], [2.4, 2.5, 2.1], pine, 0.14)
  y.box([0, 3.65, -0.9], [2.85, 0.32, 2.55], plank, 0.1)
  y.box([0, 2.85, -1.97], [1.6, 0.75, 0.08], glass, 0.03)
  for (const x of [-1.21, 1.21]) {
    y.ring([x, 2.55, -0.9], 0.42, 0.1, darkWood, [0, Math.PI / 2, 0])
    y.sphere([x, 2.55, -0.9], [0.05, 0.35, 0.35], glass)
  }
  // Step block behind the cabin, then the tall funnel.
  y.box([0, 1.55, 0.6], [2.0, 1.0, 1.1], plank, 0.1)
  y.rod([0, 1.05, 1.6], [0, 4.7, 1.6], 0.5, pine, 0.5, 22)
  y.rod([0, 4.68, 1.6], [0, 4.72, 1.6], 0.34, darkWood, 0.34, 22)
  // Crate near the stern (the after deck z 3.3..4.4 stays free for people).
  y.box([0.9, 1.5, 2.85], [1.0, 0.9, 1.0], plank, 0.05)
  for (const dx of [-0.36, 0.36]) y.box([0.9 + dx, 1.5, 3.36], [0.12, 0.92, 0.04], darkWood, 0.01)
  // Tyre fenders hung on rope from the rim, two each side.
  for (const s of [-1, 1])
    for (const z of [-2.4, 1.9]) {
      const rim = toyHullPoint(s, z, 1, 0)
      const at: Pt = [rim[0] + s * 0.32, rim[1] - 0.75, z]
      y.ring(at, 0.42, 0.17, tyre, [0, Math.PI / 2, 0])
      y.rod([rim[0], rim[1] + 0.05, z], [at[0], at[1] + 0.42, z], 0.04, rope, 0.04, 5)
    }

  const geometry = y.finish()
  const toon = (map?: Texture) => new ShaderMaterial({
    defines: map ? { MAPPED: 1 } : {},
    // Generated meshes have stray open edges; draw both sides so they never show holes.
    side: map ? DoubleSide : FrontSide,
    uniforms: map ? { ...world, uMap: { value: map } } : world,
    vertexShader: `
      #ifdef MAPPED
        varying vec2 vUv;
      #else
        attribute vec3 albedo, surface;
      #endif
      varying vec3 vTint, vSurface, vNormal, vWorld, vLocal;
      void main() {
        #ifdef MAPPED
          vUv = uv; vTint = vec3(1.); vSurface = vec3(0.);
        #else
          vTint = albedo; vSurface = surface;
        #endif
        vLocal = position;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vWorld = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
      }`,
    fragmentShader:
      common +
      `
      varying vec3 vTint, vSurface, vNormal, vWorld, vLocal;
      #ifdef MAPPED
        uniform sampler2D uMap;
        varying vec2 vUv;
      #endif
      void main() {
        vec3 n = normalize(vNormal);
        #ifdef MAPPED
          // The baked texture is bright and saturated; settle it towards the
          // blueprint's natural beech so the warm toon sun does not push it yellow.
          vec3 tint = texture2D(uMap, vUv).rgb;
          tint = mix(vec3(dot(tint, vec3(.3,.59,.11))), tint, .7) * .82;
        #else
          vec3 tint = vTint;
        #endif
        // Soft wood grain: long wavy streaks along the boat.
        float grain = sin(vLocal.y * 30. + sin(vLocal.z * 1.5 + vLocal.x * 2.) * 2.6)
                    * (.6 + .4 * sin(vLocal.x * 7. + vLocal.z * .8));
        vec3 albedo = tint * (1. + .14 * grain * vSurface.y);
        // Toon light from the scene's one light (sun by day, moon at night).
        float l = dot(n, uLight);
        #ifdef MAPPED
          // The generated mesh's normals ripple a little; a hard toon step
          // turns that into blotches, so its light rolls off gently.
          float key = smoothstep(-.35, .55, l);
        #else
          float key = smoothstep(-.05, .15, l) * (.75 + .25 * smoothstep(.4, .7, l));
        #endif
        float day = smoothstep(.05, .5, uDay);
        vec3 keyCol = mix(vec3(.32,.38,.5) * .45, sunTint(), day);
        vec3 sky = mix(vec3(.16,.2,.3), vec3(.34,.48,.72), n.y * .5 + .5) * mix(.22, 1., day);
        vec3 color = albedo * (keyCol * key + sky);
        color += albedo * .1 * pow(1. - max(0., dot(n, normalize(cameraPosition - vWorld))), 3.);
        // Contact with the sea: wet, darker wood just above the waterline,
        // and turquoise light bounced up from the water onto the hull's
        // lower, downward-facing sides.
        float above = vWorld.y - uHull.y;
        float wet = 1. - smoothstep(.05, .55, above);
        color *= 1. - .28 * wet;
        float bounce = (1. - smoothstep(0., 1.6, above)) * (.4 + .6 * max(0., -n.y) + .3 * (1. - abs(n.y)));
        color += albedo * vec3(.02, .2, .24) * bounce * mix(.25, 1., day);
        gl_FragColor = vec4(air(color, normalize(vWorld - cameraPosition), length(cameraPosition - vWorld)), 1.);
      }`,
  })
  // Drawn outline, kept about the same width on screen at any distance.
  const outline = new ShaderMaterial({
    uniforms: world,
    side: BackSide,
    vertexShader: `
      uniform float uOutline, uDay;
      void main() {
        vec3 w = (modelMatrix * vec4(position, 1.)).xyz;
        vec3 n = normalize(mat3(modelMatrix) * normal);
        // Thinner at night, where a line reads louder than the dim boat.
        float width = uOutline * mix(.55, 1., smoothstep(.05, .5, uDay));
        w += n * width * .0022 * length(cameraPosition - w);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader:
      common +
      `
      uniform float uOutline;
      void main() {
        if (uOutline < .01) discard;
        // Warm walnut ink by day, a deep blue-brown by night.
        // Always darker than the darkest wood it frames: the auto exposure and
        // the grade's lifted blacks raise it, so night ink sits near black.
        vec3 ink = mix(vec3(.004,.005,.008), vec3(.13,.075,.04), smoothstep(.05, .5, uDay));
        gl_FragColor = vec4(ink, 1.);
      }`,
  })
  const group = new Group()
  // Hand-built tug first; the generated model replaces it once it loads.
  // The hand-built tug is only a fallback: the game waits for the model
  // behind the loading screen (see ready) and shows this one only if the
  // model cannot be loaded.
  const built = new Mesh(geometry, toon())
  let loaded: () => void = () => {}
  const ready = new Promise<void>((resolve) => (loaded = resolve))
  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load('models/toyboat.glb', (gltf) => {
    const model = gltf.scene
    // The source model lies along X; turn it so its length runs along Z,
    // bow to -Z, and scale it to the hull's length with the keel at the
    // hull's keel depth.
    model.rotation.y = MODEL_YAW
    const box = new Box3().setFromObject(model)
    const size = box.getSize(new Vector3())
    const scale = (TOY_STERN - TOY_BOW) / size.z
    model.scale.setScalar(scale)
    box.setFromObject(model)
    const centre = box.getCenter(new Vector3())
    // Sit it high enough that the tyre fenders clear the water, as drawn.
    model.position.set(-centre.x, -0.85 - box.min.y, (TOY_BOW + TOY_STERN) / 2 - centre.z)
    const meshes: Mesh[] = []
    model.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o)
    })
    // Outline shells are added after the walk, so it never visits them.
    for (const o of meshes) {
      {
        const map = (o.material as { map?: Texture | null }).map ?? null
        if (map) map.colorSpace = SRGBColorSpace
        o.material = toon(map ?? undefined)
        // Inverted-hull outline: the same mesh pushed out along its normals,
        // drawing only back faces in a warm dark brown.
        const shell = new Mesh(o.geometry, outline)
        shell.renderOrder = -1
        o.add(shell)
      }
    }
    group.add(model)
    seatLantern(model)
    loaded()
  }, undefined, (error) => {
    console.warn('Toy boat model failed to load; using the built tug', error)
    group.add(built)
    loaded()
  })
  // A small wooden lantern on the front of the cabin roof: dark post and
  // cap, warm glass. It is where the searchlight comes from on the toy.
  const lantern = new Group()
  const lanternWood = new Yard()
  lanternWood.rod([0, 0, 0], [0, 0.22, 0], 0.09, darkWood, 0.09, 10)
  lanternWood.rod([0, 0.52, 0], [0, 0.6, 0], 0.2, darkWood, 0.05, 12)
  lantern.add(new Mesh(lanternWood.finish(), toon()))
  const lanternGlass = new Mesh(new SphereGeometry(0.17, 14, 10), new MeshBasicMaterial({ color: 0xffc46a }))
  lanternGlass.position.y = 0.37
  lanternGlass.scale.set(1, 1.15, 1)
  lantern.add(lanternGlass)
  lantern.scale.setScalar(1.6)
  lantern.position.copy(TOY_LANTERN).setY(TOY_LANTERN.y - 0.6)
  group.add(lantern)
  // Find the model's cabin roof: cast straight down along the centre line
  // and take the most forward point still at roof height.
  function seatLantern(model: Group) {
    group.updateMatrixWorld(true)
    const ray = new Raycaster()
    const down = new Vector3(0, -1, 0)
    const hits: Vector3[] = []
    for (let z = TOY_BOW + 1; z < TOY_STERN - 1; z += 0.1) {
      ray.set(group.localToWorld(new Vector3(0, 20, z)), down)
      const hit = ray.intersectObject(model, true)[0]
      if (hit) hits.push(group.worldToLocal(hit.point.clone()))
    }
    // The roof: the highest broad surface, below the funnel's rim (the
    // funnel is narrow, so it shows up as a short run of very high hits).
    hits.sort((a, b) => b.y - a.y)
    const roofY = hits.find((p, i) => i > 8 && hits[i - 8].y - p.y < 0.05)?.y
    if (roofY === undefined) return
    const roof = hits.filter((p) => Math.abs(p.y - roofY) < 0.08)
    const front = roof.reduce((a, b) => (b.z < a.z ? b : a))
    TOY_LANTERN.set(0, roofY + 0.6, front.z + 0.45)
    // The funnel is the highest thing on the boat and hollow, so look for
    // its rim off the centre line: smoke leaves from its middle, at the rim.
    let rim: Vector3 | null = null
    for (const x of [-0.5, -0.3, 0.3, 0.5])
      for (let z = TOY_BOW + 1; z < TOY_STERN - 1; z += 0.1) {
        ray.set(group.localToWorld(new Vector3(x, 20, z)), down)
        const hit = ray.intersectObject(model, true)[0]
        if (!hit) continue
        const p = group.worldToLocal(hit.point.clone())
        if (!rim || p.y > rim.y) rim = p
      }
    if (rim) TOY_FUNNEL.set(0, rim.y, rim.z)
    lantern.position.set(0, roofY, front.z + 0.45)
  }
  return {
    group,
    ready,
    update(vessel: Vessel) {
      group.position.copy(vessel.position)
      group.quaternion.copy(vessel.attitude)
      // Lit at night, plain amber glass by day.
      const day = Math.min(1, Math.max(0, (world.uDay.value - 0.05) / 0.45))
      lanternGlass.material.color.setRGB(1 - 0.35 * day, 0.77 - 0.3 * day, 0.42 - 0.22 * day)
    },
  }
}
