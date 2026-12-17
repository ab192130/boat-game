import { Scene, Vector3, WebGLRenderer } from 'three'
import { StormAudio } from './atmosphere/audio.ts'
import { Lightning } from './atmosphere/lightning.ts'
import { rain } from './atmosphere/rain.ts'
import { makeSky } from './atmosphere/sky.ts'
import { Spray } from './atmosphere/spray.ts'
import { makeBoat } from './boat/boat.ts'
import { makeToyBoat } from './boat/toyBoat.ts'
import { Smoke } from './boat/smoke.ts'
import { HarbourLife } from './world/harbourLife.ts'
import { Gulls } from './world/gulls.ts'
import { Depth } from './depth/depth.ts'
import { Ocean } from './ocean/grid.ts'
import { Lens } from './render/post.ts'
import { loadMaps, placeLights, worldUniforms } from './render/world.ts'
import { Chase } from './simulation/camera.ts'
import { Controls, initialEncounters } from './simulation/controls.ts'
import { Encounters } from './simulation/encounters.ts'
import { Vessel } from './simulation/vessel.ts'
import { homeWaters } from './world/archipelago.ts'
import { islandHeight, makeIslands, shoreDistanceTexture, shoreTexture } from './world/island.ts'
import { loadIslandProps } from './world/props.ts'
import { debugPanel } from './debug.ts'
import { Weather } from './atmosphere/weather.ts'
import { WakeTrail, waveLinesTexture } from './world/wakeTrail.ts'
import { Ripples } from './world/ripples.ts'
import { smooth } from './simulation/math.ts'

// The sun's path over a 24-hour clock: up at 06:00 in the east, highest
// (about 60 degrees) at 12:00 over the northern sky, down at 18:00 in the west.
function sunDirection(hour: number, out: Vector3) {
  const p = (hour - 6) / 12
  const elevation = (62 * Math.sin(p * Math.PI) - 2) * (Math.PI / 180)
  const azimuth = (90 - 180 * p) * (Math.PI / 180)
  return out.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation))
}
// The moon: up from dusk to dawn on a low arc (peak ~16 deg) so it sits in
// the chase camera's view; rises in the east after sunset, sets in the west.
function moonDirection(hour: number, out: Vector3) {
  const p = (((hour - 18 + 24) % 24) / 12)
  const elevation = (18 * Math.sin(p * Math.PI) - 2) * (Math.PI / 180)
  const azimuth = (70 - 140 * p) * (Math.PI / 180)
  return out.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation))
}
const MOON = new Vector3(-0.18, 0.21, -1).normalize()
const UP = new Vector3(0, 1, 0)
const moonVec = new Vector3()
const moonVec2 = new Vector3()

declare function loadingProgress(percent: number): void
const loading = document.getElementById('loading')!
const meter = document.getElementById('progress')!
meter.dataset.started = 'true'
meter.textContent = 'Preparing scene'
loadingProgress(100)

function showError(error: unknown) {
  console.error(error)
  meter.hidden = true
  document.getElementById('failure')!.textContent =
    'Unable to start the game. Check that WebGL 2 and hardware acceleration are enabled.'
  document.getElementById('retry')!.hidden = false
}

function reveal() {
  document.getElementById('settings')!.hidden = false
  loading.classList.add('ready')
  loading.setAttribute('aria-hidden', 'true')
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) loading.remove()
  else window.setTimeout(() => loading.remove(), 350)
}

async function launch() {
  const canvas = document.querySelector('canvas')!
  const renderer = new WebGLRenderer({
    canvas,
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  })
  const compact = matchMedia('(pointer:coarse)').matches
  const hdr =
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float')
  const maps = loadMaps()
  const sound = new StormAudio()
  const world = worldUniforms(await maps)
  const ocean = new Ocean(renderer, world, hdr, compact)
  const depth = new Depth(world, hdr, compact)
  const vessel = new Vessel()
  const boat = makeBoat(world)
  // The toon style sails the wooden toy tug; the realistic style keeps the
  // steel boat.
  const toyBoat = makeToyBoat(world)
  const smoke = new Smoke(world)
  // Each engine beat puffs smoke from the funnel, so sound and picture agree.
  sound.onBeat = (strength) => smoke.beat(strength)
  const steelParts = [...boat.group.children]
  const spray = new Spray(world, compact)
  const options = new URLSearchParams(location.search)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const flashes = !reduced && options.get('lightning') !== 'off'
  const seed = crypto.getRandomValues(new Uint32Array(1))[0]
  // The weather: wind (sea, cloud speed), cloud cover (rain, lightning), hour.
  const weather = new Weather()
  const storm = new Lightning(world, flashes, seed ^ 0x243f6a88)
  const events = new Encounters(ocean.sea.rogue, seed, initialEncounters(options))
  // The storm comes from one side of the archipelago, so the lee of every
  // island stays on the same side. Rogue fronts travel towards -normal.
  const archipelago = homeWaters()
  const life = new HarbourLife(world, archipelago.isles)
  const gulls = new Gulls(archipelago.isles)
  ocean.sea.shelter = (x, z) => archipelago.calm(x, z)
  ocean.sea.rogue.nx = -archipelago.leeX
  ocean.sea.rogue.nz = -archipelago.leeZ
  world.uLee.value.set(archipelago.leeX, archipelago.leeZ)
  archipelago.isles.forEach((isle, i) => world.uIsles.value[i].set(isle.x, isle.z, isle.radius, 0))
  archipelago.stacks.forEach((s, i) => world.uStacks.value[i].set(s.x, s.z, s.r, 0))
  world.uShore.value = shoreTexture(archipelago.isles)
  world.uShoreSdf.value = shoreDistanceTexture(archipelago.isles)
  world.uLines.value = waveLinesTexture()
  const islands = makeIslands(archipelago, world)
  // Palms and rocks load in the background; the game never waits on them.
  let props: Parameters<typeof islands.bake>[2] | null = null
  const bakedSun = new Vector3()
  let bakedAt = 0
  loadIslandProps(archipelago, world, islandHeight, islands.shadows)
    .then(({ group, meshes }) => {
      islands.group.add(group)
      props = meshes
      islands.bake(renderer, scene, meshes)
      bakedSun.copy(world.uSunDir.value)
    })
    .catch((error) => console.warn('Island props failed to load', error))
  const camera = new Chase()
  const post = new Lens(renderer, world, hdr)
  const controls = new Controls(canvas, camera, sound, storm, events.enabled)
  const scene = new Scene()
  const rainfall = rain(world, compact)
  const trail = new WakeTrail(world)
  const ripples = new Ripples(world)
  scene.add(trail.group, ripples.group, smoke.mesh, life.group, gulls.group)
  scene.add(makeSky(world), ocean.mesh, islands.group, boat.group, toyBoat.group, spray.group, storm.mesh, rainfall)
  function resize() {
    const w = Math.max(1, innerWidth),
      h = Math.max(1, innerHeight)
    const scale = Math.min(devicePixelRatio, Math.sqrt((compact ? 1.31e6 : 2.53e6) / (w * h)))
    post.resize(Math.round(w * scale), Math.round(h * scale))
    camera.resize(w / h)
  }
  window.addEventListener('resize', resize)
  resize()
  const startTime = 2.3
  let time = startTime
  let last = 0
  // Enter the scene already under way. Integrate the actual hull and spray
  // through the preceding trough so there is no burst of particles at startup.
  vessel.position.set(-57, 0, -9.12)
  const debug = debugPanel({ vessel, storm, weather, archipelago, world, camera, start: { x: -57, z: -9.12 } })
  events.update(0, vessel.position)
  for (let i = 6; i > 0; i--) ocean.sea.update(startTime - 0.6 - i * 0.18, 0.18)
  for (let i = 11; i >= 0; i--) {
    const t = startTime - i * 0.05
    ocean.sea.update(t, 0.05)
    vessel.step(0.05, ocean.sea, controls.helm)
    camera.update(vessel, ocean.sea, 0.05)
    spray.update(vessel, ocean.sea, camera.camera.position, t, 0.05)
  }
  function tick(ms: number) {
    const first = last === 0
    const delta = first ? 1 / 60 : Math.max(0, Math.min(0.067, (ms - last) * 0.001))
    last = ms
    // Time of day and weather, every frame (paused too, so debug sliders show):
    // the clock places the sun; the light is the sun's height times the clear
    // sky; the wind alone sets the sea and the clouds' speed.
    const hour = weather.hour
    sunDirection(hour, world.uSunDir.value)
    // The moon runs the same arc twelve hours behind the sun.
    moonDirection(hour, world.uMoonDir.value)
    const sunUp = smooth(-0.1, 0.2, world.uSunDir.value.y)
    world.uFair.value = weather.fair
    world.uClear.value = 1 - weather.clouds
    world.uDay.value = sunUp * (0.35 + 0.65 * world.uClear.value)
    // Grey before sunrise and after sunset.
    world.uDawn.value = smooth(-0.35, -0.02, world.uSunDir.value.y)
    // One light: the moon at night, the sun by toon day.
    // In the toon style the night light comes from the moon where it is in
    // the sky (kept a little high so the water still catches it).
    const moon = world.uMoonDir.value
    const moonLight = moonVec.set(moon.x, Math.max(moon.y, 0.21), moon.z).normalize()
    // As soon as the moon is up its light comes from where it is drawn; the
    // fixed MOON direction is only a fallback while it is below the horizon
    // (a slow blend here put the glint far off to one side of a rising moon).
    const nightLight = moonVec2.copy(MOON).lerp(moonLight, world.uToon.value * smooth(-0.06, -0.02, moon.y)).normalize()
    // The light's direction is the sun's as long as the sun is up at all,
    // even when low and dim: the glint on the sea must sit under the sun.
    // It hands over to the moon only around sunset itself.
    const sunAbove = smooth(-0.04, 0.02, world.uSunDir.value.y)
    // At sunset the moon rises on the opposite side of the sky, so a plain
    // blend of the two would point sideways and throw the glint off to one
    // side of both. Hand over through the zenith instead.
    const hand = world.uToon.value * sunAbove
    world.uLight.value
      .lerpVectors(nightLight, world.uSunDir.value, hand)
      .addScaledVector(UP, 4 * hand * (1 - hand))
      .normalize()
    // Island shadows follow the sun: re-render the maps when it has moved.
    if (props && world.uSunDir.value.angleTo(bakedSun) > 0.004 && ms - bakedAt > 150) {
      islands.bake(renderer, scene, props)
      bakedSun.copy(world.uSunDir.value)
      bakedAt = ms
    }
    if (first || controls.needsDraw) {
      const dt = controls.paused ? 0 : delta
      weather.advance(dt)
      const changed = controls.encounters !== events.enabled
      if (first || dt > 0 || changed) {
        time += dt
        world.uTime.value = time
        const hadWave = ocean.sea.rogue.amplitude > 0
        if (changed) events.setEnabled(controls.encounters)
        events.fair = weather.fair
        events.update(time - startTime, vessel.position)
        if (changed && (hadWave || ocean.sea.rogue.amplitude > 0)) spray.resetSurface()
        if (first || dt > 0) {
          // Fair weather follows the daylight: a calm day, a storm at night.
          ocean.sea.fair = weather.fair
          ocean.sea.update(time, dt)
          vessel.step(dt, ocean.sea, controls.sample())
          archipelago.collide(vessel)
        } else {
          // Rebase a paused hull without advancing the clock or helm.
          vessel.followWave(ocean.sea)
        }
        boat.update(vessel, time, renderer)
        toyBoat.update(vessel)
        const toy = world.uToon.value > 0.5
        toyBoat.group.visible = toy
        for (const part of steelParts) part.visible = !toy
        islands.update(time)
        // Toon lookdev: clear daylight has no rain.
        world.uRain.value = weather.rain
        rainfall.visible = weather.rain > 0.001
        debug()
        placeLights(world, vessel)
        ocean.upload(renderer, vessel, time)
        world.uStorm.value = ocean.sea.surge * (1 - ocean.sea.fair)
      }
      camera.update(vessel, ocean.sea, delta)
      // Lightning only under thunder cloud.
      storm.fair = weather.thunder ? 0 : 1
      const thunder = storm.update(
        time - startTime,
        camera.camera.position,
        vessel.position,
        events.enabled,
      )
      if (dt > 0) {
        spray.update(vessel, ocean.sea, camera.camera.position, time, dt)
        trail.update(vessel, ocean.sea, time)
        ripples.update(vessel, ocean.sea, time)
        smoke.update(vessel, dt, world.uToon.value > 0.5)
        life.update(time, (x, z) => ocean.sea.height(x, z), world.uToon.value > 0.5)
        gulls.update(time, dt, world.uDay.value, world.uToon.value > 0.5)
        {
          // Gull calls: strongest within ~150 m of an island's shore, by day.
          let best = Infinity, gx = 0, gz = 0
          for (const isle of archipelago.isles) {
            const d = Math.hypot(isle.x - vessel.position.x, isle.z - vessel.position.z) - isle.radius
            if (d < best) [best, gx, gz] = [d, isle.x, isle.z]
          }
          const day = Math.min(1, Math.max(0, (world.uDay.value - 0.15) / 0.3))
          sound.setGulls(Math.max(0, 1 - Math.max(0, best) / 250) * day, gx, gz)
        }
        sound.update(
          time,
          vessel,
          ocean.sea.surge,
          thunder,
          camera.camera,
          storm.mesh.position,
          events,
          storm.pressure,
          weather.fair,
          world.uToon.value > 0.5,
        )
      }
      depth.render(renderer, camera.camera, events, storm.reveal)
      post.render(scene, camera.camera, dt)
    }
    requestAnimationFrame(tick)
  }
  // Everything the first frame needs is ready behind the loading screen: the
  // boat model, then every shader compiled and every texture uploaded, so the
  // game opens on a clean frame with no hitch.
  await toyBoat.ready
  await renderer.compileAsync(scene, camera.camera)
  requestAnimationFrame((ms) => {
    try {
      tick(ms)
      reveal()
    } catch (error) {
      showError(error)
    }
  })
}
launch().catch(showError)
