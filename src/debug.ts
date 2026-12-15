import type { Lightning } from './atmosphere/lightning.ts'
import type { Chase } from './simulation/camera.ts'
import type { Weather } from './atmosphere/weather.ts'
import type { Night } from './simulation/night.ts'
import type { Vessel } from './simulation/vessel.ts'
import type { Archipelago } from './world/archipelago.ts'
import type { World } from './render/world.ts'

// Development panel: set the time of night, jump around the map, force
// lightning and fill the deck. Opens with the ` key in development builds,
// or in any build with ?debug in the address.
export function debugPanel(game: {
  night: Night
  vessel: Vessel
  storm: Lightning
  weather: Weather
  archipelago: Archipelago
  world: World
  camera: Chase
  start: { x: number; z: number }
}) {
  // Experimental project: the panel ships in every build. Its open/closed
  // state is remembered; ?debug forces it open.
  const { night, vessel, storm, weather, archipelago, start, world, camera } = game
  const panel = document.createElement('div')
  panel.id = 'debug'
  const SHOWN = 'boat-game.debug'
  panel.hidden = !(new URLSearchParams(location.search).has('debug') || localStorage.getItem(SHOWN) === '1')
  const toggle = document.createElement('button')
  toggle.id = 'debug-toggle'
  toggle.textContent = 'Debug'
  toggle.title = 'Show or hide the debug panel (` or F2)'
  const setShown = (shown: boolean) => {
    panel.hidden = !shown
    toggle.classList.toggle('on', shown)
    localStorage.setItem(SHOWN, shown ? '1' : '0')
  }
  toggle.addEventListener('click', () => setShown(panel.hidden))
  panel.innerHTML = `
    <header><b>Debug</b> <small>\` or F2</small></header>
    <b>World</b>
    <label>Night <input id="dbg-time" type="range" min="0" max="1" step="0.005"> <span id="dbg-clock"></span></label>
    <label>Clock speed <select id="dbg-rate">
      <option value="0">frozen</option><option value="1" selected>1×</option>
      <option value="4">4×</option><option value="16">16×</option></select></label>
    <label>Style <select id="dbg-style">
      <option value="0">realistic</option><option value="1">toon (sky)</option></select></label>
    <label>Time <input id="dbg-hour" type="range" min="0" max="24" step="0.05" value="19"> <span></span></label>
    <label>Wind <input id="dbg-wind" type="range" min="0" max="1" step="0.01" value="0"> <span></span></label>
    <label>Clouds <input id="dbg-clouds" type="range" min="0" max="1" step="0.01" value="0"> <span></span></label>
    <div id="dbg-presets"></div>
    <b>Camera</b>
    <label>Look down <input id="dbg-ctilt" type="range" min="0" max="0.9" step="0.01" value="0"> <span></span></label>
    <label>Distance <input id="dbg-crange" type="range" min="0.6" max="2.5" step="0.01" value="1"> <span></span></label>
    <b>Foam</b>
    <label>Lift <input data-ray="uFoamLift" type="range" min="0" max="1" step="0.01"> <span></span></label>
    <label>Crests <input data-ray="uFoamCrest" type="range" min="0" max="1" step="0.01"> <span></span></label>
    <label>Wake <input data-ray="uFoamWake" type="range" min="0" max="1" step="0.01"> <span></span></label>
    <label>Surf <input data-ray="uFoamSurf" type="range" min="0" max="1" step="0.01"> <span></span></label>
    <label>Line size <input data-ray="uLineSize" type="range" min="0.3" max="3" step="0.05" value="3"> <span></span></label>
    <label>Calm lines <input data-ray="uLineCalm" type="range" min="0" max="1" step="0.01" value="0.8"> <span></span></label>
    <label>Line reach <input data-ray="uLineReach" type="range" min="100" max="2000" step="10" value="2000"> <span></span></label>
    <label>Clear round boat <input data-ray="uLineClear" type="range" min="0" max="120" step="1" value="120"> <span></span></label>
    <b>Grade</b>
    <label>Storybook <input data-ray="uGrade" type="range" min="0" max="1" step="0.01"> <span></span></label>
    <label>Outline <input data-ray="uOutline" type="range" min="0" max="3" step="0.05"> <span></span></label>
    <b>Sun rays</b>
    <label>Strength <input data-ray="uRayStrength" type="range" min="0" max="3" step="0.05"> <span></span></label>
    <label>Length <input data-ray="uRayLength" type="range" min="0.9" max="0.995" step="0.001"> <span></span></label>
    <label>Stylise <input data-ray="uRayStyle" type="range" min="0" max="1" step="0.05"> <span></span></label>
    <label>Bands <input data-ray="uRayBands" type="range" min="1" max="6" step="1"> <span></span></label>
    <label>Fan <input data-ray="uRayFan" type="range" min="0" max="1" step="0.05"> <span></span></label>
    <b>Tools</b>
    <div id="dbg-jumps"></div>
    <div>
      <button data-act="bolt">Lightning</button>
      <button data-act="fill">Fill deck</button>
      <button data-act="empty">Empty deck</button>
    </div>
    <pre id="dbg-read"></pre>`
  // Fold each <b>heading</b> and the rows under it into a collapsible
  // section; which ones are open is remembered.
  const OPEN = 'boat-game.debug.open'
  const open = new Set<string>(JSON.parse(localStorage.getItem(OPEN) ?? '["World"]'))
  let section: HTMLDetailsElement | null = null
  for (const node of [...panel.childNodes]) {
    if (node instanceof HTMLElement && node.tagName === 'B') {
      const name = node.textContent ?? ''
      section = document.createElement('details')
      section.open = open.has(name)
      const summary = document.createElement('summary')
      summary.textContent = name
      section.append(summary)
      const s = section
      s.addEventListener('toggle', () => {
        if (s.open) open.add(name)
        else open.delete(name)
        localStorage.setItem(OPEN, JSON.stringify([...open]))
      })
      panel.insertBefore(section, node)
      node.remove()
    } else if (section) section.append(node)
  }
  document.body.append(panel, toggle)
  setShown(!panel.hidden)
  const css = document.createElement('style')
  css.textContent = `
    #debug { position: fixed; left: 10px; top: 10px; z-index: 5; box-sizing: border-box;
      width: min(300px, calc(100vw - 20px)); padding: 10px 12px; overscroll-behavior: contain;
      background: #030c14e6; color: #f6f5f0; font: 12px/1.5 system-ui, sans-serif; border-radius: 8px;
      display: grid; gap: 6px; max-height: calc(100dvh - 60px); overflow: hidden auto; }
    #debug-toggle { position: fixed; left: 10px; bottom: 10px; z-index: 6; padding: 4px 10px;
      font: 12px system-ui, sans-serif; color: #f6f5f0; background: #030c14cc; border: 1px solid #ffffff33;
      border-radius: 6px; cursor: pointer; }
    #debug-toggle.on { background: #6b4fd8; }
    #debug[hidden] { display: none; }
    #debug header { display: flex; justify-content: space-between; align-items: baseline; }
    #debug header small { opacity: .6; }
    #debug details { display: grid; gap: 6px; border-top: 1px solid #ffffff1a; padding-top: 6px; }
    #debug details[open] { padding-bottom: 4px; }
    #debug summary { cursor: pointer; font-weight: 600; user-select: none; margin-bottom: 4px; }
    #debug label { display: grid; grid-template-columns: 78px minmax(0, 1fr) 50px; align-items: center;
      gap: 6px; margin: 4px 0; }
    #debug input, #debug select { min-width: 0; width: 100%; box-sizing: border-box; margin: 0; }
    #debug label > span { text-align: right; font-variant-numeric: tabular-nums; overflow: hidden;
      text-overflow: ellipsis; white-space: nowrap; }
    #debug button { font: inherit; margin: 2px 2px 0 0; padding: 2px 6px; cursor: pointer; }
    #debug pre { margin: 0; font: 11px/1.45 ui-monospace, monospace; white-space: pre-wrap; }`
  document.head.append(css)

  const time = panel.querySelector<HTMLInputElement>('#dbg-time')!
  const style = panel.querySelector<HTMLSelectElement>('#dbg-style')!
  const params = new URLSearchParams(location.search)
  if (params.has('toon')) world.uToon.value = 1
  if (params.has('realistic')) world.uToon.value = 0
  // ?t=0.8 starts the night at that point (0 dusk, 1 dawn).
  if (params.has('t')) night.clock = Number(params.get('t')) * night.rules.length
  style.value = String(world.uToon.value)
  style.addEventListener('change', () => (world.uToon.value = Number(style.value)))
  // Wind: 0 calm, 1 full storm. ?wind=0.3 sets it; the old ?day=1 means calm.
  const wind = panel.querySelector<HTMLInputElement>('#dbg-wind')!
  const windLabel = wind.nextElementSibling!
  if (params.has('day')) {
    // Old lookdev links: a calm, clear morning.
    weather.wind = weather.clouds = 1 - Number(params.get('day') || 1)
    weather.hour = 8.5
  }
  if (params.has('clouds')) weather.clouds = Number(params.get('clouds'))
  // ?hold: start with the boat held still (as when taking people aboard).
  // Camera trial: ?view=tilt,range (e.g. 0.5,1.6) for a higher toy-world view.
  const ctilt = panel.querySelector<HTMLInputElement>('#dbg-ctilt')!
  const crange = panel.querySelector<HTMLInputElement>('#dbg-crange')!
  if (params.has('view')) {
    const [t, r] = params.get('view')!.split(',').map(Number)
    ctilt.value = String(t || 0)
    crange.value = String(r || 1)
  }
  const showCam = () => {
    camera.viewTilt = Number(ctilt.value)
    camera.viewRange = Number(crange.value)
    ctilt.nextElementSibling!.textContent = ctilt.value
    crange.nextElementSibling!.textContent = crange.value
  }
  ctilt.addEventListener('input', showCam)
  crange.addEventListener('input', showCam)
  showCam()
  if (params.has('hold')) {
    vessel.hold = true
    vessel.speed = 0
    vessel.throttle = 0
  }
  if (params.has('hour')) weather.hour = Number(params.get('hour'))
  // Clouds and time of day: moving the Time slider takes the clock over from
  // the night mission.
  const clouds = panel.querySelector<HTMLInputElement>('#dbg-clouds')!
  const cloudsLabel = clouds.nextElementSibling!
  clouds.value = String(weather.clouds)
  cloudsLabel.textContent = weather.clouds.toFixed(2)
  clouds.addEventListener('input', () => {
    weather.clouds = Number(clouds.value)
    cloudsLabel.textContent = weather.clouds.toFixed(2)
  })
  // Weather presets: wind and clouds together. Rain starts at 0.6 cloud,
  // lightning above 0.85.
  const presets: [string, number, number][] = [
    ['Clear', 0.1, 0.15],
    ['Cloudy', 0.35, 0.55],
    ['Rain', 0.4, 0.8],
    ['Storm', 1, 1],
  ]
  for (const [name, w, c] of presets) {
    const b = document.createElement('button')
    b.textContent = name
    b.addEventListener('click', () => {
      weather.wind = w
      weather.clouds = c
      wind.value = String(w)
      clouds.value = String(c)
      showWind()
      cloudsLabel.textContent = c.toFixed(2)
    })
    panel.querySelector('#dbg-presets')!.append(b)
  }
  const hour = panel.querySelector<HTMLInputElement>('#dbg-hour')!
  const hourLabel = hour.nextElementSibling!
  const showHour = (h: number) => {
    const m = Math.round(h * 60) % 1440
    hourLabel.textContent = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  }
  if (weather.hour !== null) hour.value = String(weather.hour)
  showHour(Number(hour.value))
  hour.addEventListener('input', () => {
    weather.hour = Number(hour.value)
    showHour(weather.hour)
  })
  if (params.has('wind')) weather.wind = Number(params.get('wind'))
  const showWind = () => (windLabel.textContent = weather.wind.toFixed(2))
  wind.value = String(weather.wind)
  showWind()
  wind.addEventListener('input', () => {
    weather.wind = Number(wind.value)
    showWind()
  })
  // Sun-ray sliders write straight into the shared uniforms.
  for (const input of panel.querySelectorAll<HTMLInputElement>('input[data-ray]')) {
    const uniform = world[input.dataset.ray as 'uRayStrength']
    const label = input.nextElementSibling!
    const show = () => (label.textContent = Number(input.value).toFixed(input.step.includes('.00') ? 3 : 2))
    input.value = String(uniform.value)
    show()
    input.addEventListener('input', () => {
      uniform.value = Number(input.value)
      show()
    })
  }
  const clock = panel.querySelector('#dbg-clock')!
  const read = panel.querySelector('#dbg-read')!
  time.addEventListener('input', () => (night.clock = Number(time.value) * night.rules.length))
  panel.querySelector<HTMLSelectElement>('#dbg-rate')!.addEventListener('change', (e) => {
    night.rate = Number((e.target as HTMLSelectElement).value)
  })

  const home = archipelago.isles[0]
  const jumps: [string, number, number][] = [
    ['Start', start.x, start.z],
    ...night.sites.map((s, i): [string, number, number] => [`Wreck ${i + 1}`, s.x, s.z + 30]),
    ...archipelago.isles.slice(1).map((s, i): [string, number, number] => [`Shelter ${i + 1}`, s.x + s.radius * 2, s.z]),
    ['Open sea', (home.x + archipelago.isles[1].x) / 2 + 200, (home.z + archipelago.isles[1].z) / 2],
  ]
  const jumpBox = panel.querySelector('#dbg-jumps')!
  for (const [name, x, z] of jumps) {
    const b = document.createElement('button')
    b.textContent = name
    b.addEventListener('click', () => {
      vessel.position.x = x
      vessel.position.z = z
      vessel.hold = false
    })
    jumpBox.append(b)
  }
  // ?at=open+sea starts at a named jump, for screenshots.
  const at = params.get('at')
  const spot = jumps.find(([name]) => name.toLowerCase() === at?.toLowerCase())
  if (spot) {
    vessel.position.x = spot[1]
    vessel.position.z = spot[2]
  }
  // ?pos=x,z starts anywhere, for close-up screenshots.
  const pos = params.get('pos')?.split(',').map(Number)
  if (pos?.length === 2 && pos.every(Number.isFinite)) {
    vessel.position.x = pos[0]
    vessel.position.z = pos[1]
  }
  panel.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).dataset.act
    if (act === 'bolt') storm.strikeNow()
    if (act === 'fill') {
      for (const t of night.targets) if (t.fate === 'water' && night.free > 0) t.fate = 'deck'
    }
    if (act === 'empty') for (const t of night.targets) if (t.fate === 'deck') t.fate = 'water'
  })
  // Keep the panel's buttons from stealing game keys.
  panel.addEventListener('keydown', (e) => e.stopPropagation())
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Backquote' || e.code === 'F2') {
      e.preventDefault()
      setShown(panel.hidden)
    }
  })

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  return () => {
    if (panel.hidden) return
    if (document.activeElement !== time) time.value = String(night.time)
    clock.textContent = mmss(night.clock)
    const p = vessel.position
    const flares = night.sites.map((_, i) => `flare ${i + 1}: ${mmss(night.flareLeft(i))}`).join('  ')
    read.textContent =
      `${night.state}  ${mmss(night.clock)} / ${mmss(night.rules.length)}\n${flares}\n` +
      `pos ${p.x.toFixed(0)}, ${p.z.toFixed(0)}  speed ${vessel.speed.toFixed(1)} m/s\n` +
      `calm ${archipelago.calm(p.x, p.z).toFixed(2)}  hold ${vessel.hold}\n` +
      `deck ${night.aboard.length}/${night.rules.deck}  lost ${night.targets.filter((t) => t.fate === 'lost').length}`
  }
}
