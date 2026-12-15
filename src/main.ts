import { Scene, Vector3, WebGLRenderer } from 'three'
import { StormAudio } from './atmosphere/audio.ts'
import { Lightning } from './atmosphere/lightning.ts'
import { rain } from './atmosphere/rain.ts'
import { makeSky } from './atmosphere/sky.ts'
import { Spray } from './atmosphere/spray.ts'
import { makeBoat } from './boat/boat.ts'
import { makeToyBoat } from './boat/toyBoat.ts'
import { Depth } from './depth/depth.ts'
import { Ocean } from './ocean/grid.ts'
import { Lens } from './render/post.ts'
import { loadMaps, placeLights, worldUniforms } from './render/world.ts'
import { Chase } from './simulation/camera.ts'
import { Controls, initialEncounters } from './simulation/controls.ts'
import { Encounters } from './simulation/encounters.ts'
import { Night, type Result, nightWrecks } from './simulation/night.ts'
import { Vessel } from './simulation/vessel.ts'
import { homeWaters } from './world/archipelago.ts'
import { islandHeight, makeIslands, shoreDistanceTexture, shoreTexture } from './world/island.ts'
import { loadIslandProps } from './world/props.ts'
import { makeWreck } from './world/wreck.ts'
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
// The night mission runs 19:00 to 05:00 on that clock.
const nightHour = (t: number) => (19 + 10 * t) % 24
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

const prompt = document.getElementById('prompt') as HTMLButtonElement
const resultPanel = document.getElementById('result')!
let promptText = ''
function showPrompt(text: string) {
  if (text === promptText) return
  promptText = text
  prompt.textContent = text
  prompt.hidden = !text
}

// The night dial: the moon travels across the arc from dusk to dawn and the
// sun brightens on the right as first light nears. No numbers.
const dial = document.getElementById('dial')!
const dialMoon = document.getElementById('dial-moon')!
const dialSun = document.getElementById('dial-sun')!
const dialPast = document.getElementById('dial-past')!
let dialStep = -1
function showDial(time: number) {
  const step = Math.round(time * 400)
  if (step === dialStep) return
  dialStep = step
  const a = Math.PI * time
  const x = (60 - 54 * Math.cos(a)).toFixed(1),
    y = (36 - 30 * Math.sin(a)).toFixed(1)
  dialMoon.setAttribute('cx', x)
  dialMoon.setAttribute('cy', y)
  dialPast.setAttribute('d', `M6 36 A54 30 0 0 1 ${x} ${y}`)
  dialSun.setAttribute('opacity', String(0.25 + 0.75 * Math.max(0, (time - 0.5) / 0.5) ** 1.5))
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
function showResult(r: Result) {
  const brought =
    r.people + r.crates === 0
      ? 'You came back with nobody.'
      : `You brought back ${[r.people && plural(r.people, 'person', 'people'), r.crates && plural(r.crates, 'crate', 'crates')]
          .filter(Boolean)
          .join(' and ')}.`
  const lost = r.lost ? `${plural(r.lost, 'person was', 'people were')} not found.` : 'Nobody was left in the water.'
  const title = r.state === 'home' ? 'Home before dawn' : 'Dawn caught you at sea'
  const how =
    r.state === 'dawn' ? '<p>The storm threw the boat ashore. One of those on deck went over the side.</p>' : ''
  resultPanel.innerHTML = `<h2>${title}</h2>${how}<p>${brought}<br>${lost}</p><small>Press Enter or tap to go out again</small>`
  resultPanel.hidden = false
}

function reveal() {
  document.getElementById('settings')!.hidden = false
  dial.hidden = false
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
  // steel boat. Only the boat's own parts swap: people on deck stay.
  const toyBoat = makeToyBoat(world)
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
  ocean.sea.shelter = (x, z) => archipelago.calm(x, z)
  ocean.sea.rogue.nx = -archipelago.leeX
  ocean.sea.rogue.nz = -archipelago.leeZ
  world.uLee.value.set(archipelago.leeX, archipelago.leeZ)
  archipelago.isles.forEach((isle, i) => world.uIsles.value[i].set(isle.x, isle.z, isle.radius, 0))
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
  const homeIsle = archipelago.isles[0]
  const wrecks = nightWrecks()
  const night = new Night(
    wrecks.targets,
    // Back in the lee of the home island, close enough to see the lighthouse.
    (x, z) => archipelago.calm(x, z) < 0.5 && Math.hypot(x - homeIsle.x, z - homeIsle.z) < homeIsle.radius * 6,
    (x, z) => archipelago.calm(x, z) > 0.85,
    wrecks.sites,
  )
  const key = matchMedia('(pointer: coarse)').matches ? '' : 'Q · '
  const camera = new Chase()
  const post = new Lens(renderer, world, hdr)
  const controls = new Controls(canvas, camera, sound, storm, events.enabled)
  const scene = new Scene()
  const wreck = makeWreck(world, night, boat.group)
  const rainfall = rain(world, compact)
  const trail = new WakeTrail(world)
  const ripples = new Ripples(world)
  scene.add(trail.group, ripples.group)
  scene.add(makeSky(world), ocean.mesh, islands.group, wreck.group, boat.group, toyBoat.group, spray.group, storm.mesh, rainfall)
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
  // Stop and take aboard. The helm does nothing while the boat holds.
  const toggleHold = () => {
    if (night.over || controls.paused) return
    vessel.hold = !vessel.hold
  }
  const again = () => night.over && location.reload()
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    if (event.code === 'KeyQ') toggleHold()
    if (event.code === 'Enter') again()
  })
  prompt.addEventListener('click', () => {
    toggleHold()
    canvas.focus({ preventScroll: true })
  })
  resultPanel.addEventListener('click', again)
  const debug = debugPanel({ night, vessel, storm, weather, archipelago, world, camera, start: { x: -57, z: -9.12 } })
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
    const hour = weather.hour ?? nightHour(night.time)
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
      const dt = controls.paused || night.over ? 0 : delta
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
          night.update(dt, vessel)
          if (night.over) {
            vessel.hold = false
            showResult(night.result())
          }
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
        wreck.update(time, ocean.sea)
        showDial(night.time)
        // Toon lookdev: clear daylight has no rain.
        world.uRain.value = weather.rain
        rainfall.visible = weather.rain > 0.001
        debug()
        // The only prompt at sea: what the stop key will do right here.
        showPrompt(
          night.over
            ? ''
            : vessel.hold
              ? night.free <= 0 && !night.boarding
                ? `Deck full · ${key}Get under way`
                : `${key}Get under way`
              : night.canStop(vessel)
                ? `${key}Stop and take aboard`
                : '',
        )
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
        )
      }
      depth.render(renderer, camera.camera, events, storm.reveal)
      post.render(scene, camera.camera, dt)
    }
    requestAnimationFrame(tick)
  }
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
