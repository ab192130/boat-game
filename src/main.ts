import { Scene, WebGLRenderer } from 'three'
import { StormAudio } from './atmosphere/audio.ts'
import { Lightning } from './atmosphere/lightning.ts'
import { rain } from './atmosphere/rain.ts'
import { makeSky } from './atmosphere/sky.ts'
import { Spray } from './atmosphere/spray.ts'
import { makeBoat } from './boat/boat.ts'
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
import { makeIslands } from './world/island.ts'
import { makeWreck } from './world/wreck.ts'
import { debugPanel } from './debug.ts'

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
  const spray = new Spray(world, compact)
  const options = new URLSearchParams(location.search)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const flashes = !reduced && options.get('lightning') !== 'off'
  const seed = crypto.getRandomValues(new Uint32Array(1))[0]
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
  const islands = makeIslands(archipelago, world)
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
  scene.add(makeSky(world), ocean.mesh, islands.group, wreck.group, boat.group, spray.group, storm.mesh, rainfall)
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
  const debug = debugPanel({ night, vessel, storm, archipelago, world, start: { x: -57, z: -9.12 } })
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
    if (first || controls.needsDraw) {
      const dt = controls.paused || night.over ? 0 : delta
      const changed = controls.encounters !== events.enabled
      if (first || dt > 0 || changed) {
        time += dt
        world.uTime.value = time
        const hadWave = ocean.sea.rogue.amplitude > 0
        if (changed) events.setEnabled(controls.encounters)
        events.fair = world.uDay.value
        events.update(time - startTime, vessel.position)
        if (changed && (hadWave || ocean.sea.rogue.amplitude > 0)) spray.resetSurface()
        if (first || dt > 0) {
          // Fair weather follows the daylight: a calm day, a storm at night.
          ocean.sea.fair = world.uDay.value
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
        islands.update(time)
        wreck.update(time, ocean.sea)
        // First light builds slowly from the start, so the sky itself is the clock.
        world.uDawn.value = night.time ** 1.7
        showDial(night.time)
        // Toon lookdev: clear daylight has no rain.
        rainfall.visible = !(world.uToon.value > 0.5 && world.uDay.value > 0.5)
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
      storm.fair = world.uDay.value
      const thunder = storm.update(
        time - startTime,
        camera.camera.position,
        vessel.position,
        events.enabled,
      )
      if (dt > 0) {
        spray.update(vessel, ocean.sea, camera.camera.position, time, dt)
        sound.update(
          time,
          vessel,
          ocean.sea.surge,
          thunder,
          camera.camera,
          storm.mesh.position,
          events,
          storm.pressure,
          world.uDay.value,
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
