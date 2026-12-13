import type { Lightning } from './atmosphere/lightning.ts'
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
  archipelago: Archipelago
  world: World
  start: { x: number; z: number }
}) {
  if (!import.meta.env.DEV && !new URLSearchParams(location.search).has('debug')) return () => {}
  const { night, vessel, storm, archipelago, start, world } = game
  const panel = document.createElement('div')
  panel.id = 'debug'
  panel.hidden = !new URLSearchParams(location.search).has('debug')
  panel.innerHTML = `
    <b>Debug</b> <small>(\` to hide)</small>
    <label>Night <input id="dbg-time" type="range" min="0" max="1" step="0.005"> <span id="dbg-clock"></span></label>
    <label>Clock speed <select id="dbg-rate">
      <option value="0">frozen</option><option value="1" selected>1×</option>
      <option value="4">4×</option><option value="16">16×</option></select></label>
    <label>Style <select id="dbg-style">
      <option value="0">realistic</option><option value="1">toon (sky)</option></select></label>
    <label>Daylight <input id="dbg-day" type="range" min="0" max="1" step="0.01" value="0"> <span>lookdev</span></label>
    <div id="dbg-jumps"></div>
    <div>
      <button data-act="bolt">Lightning</button>
      <button data-act="fill">Fill deck</button>
      <button data-act="empty">Empty deck</button>
    </div>
    <pre id="dbg-read"></pre>`
  document.body.append(panel)
  const css = document.createElement('style')
  css.textContent = `
    #debug { position: fixed; left: 10px; top: 10px; z-index: 5; width: 260px; padding: 10px 12px;
      background: #030c14e6; color: #f6f5f0; font: 12px/1.5 system-ui, sans-serif; border-radius: 8px;
      display: grid; gap: 6px; }
    #debug[hidden] { display: none; }
    #debug label { display: grid; grid-template-columns: 70px 1fr auto; align-items: center; gap: 6px; }
    #debug button { font: inherit; margin: 2px 2px 0 0; padding: 2px 6px; cursor: pointer; }
    #debug pre { margin: 0; font: 11px/1.45 ui-monospace, monospace; white-space: pre-wrap; }`
  document.head.append(css)

  const time = panel.querySelector<HTMLInputElement>('#dbg-time')!
  const style = panel.querySelector<HTMLSelectElement>('#dbg-style')!
  const params = new URLSearchParams(location.search)
  if (params.has('toon')) world.uToon.value = 1
  // ?t=0.8 starts the night at that point (0 dusk, 1 dawn).
  if (params.has('t')) night.clock = Number(params.get('t')) * night.rules.length
  style.value = String(world.uToon.value)
  style.addEventListener('change', () => (world.uToon.value = Number(style.value)))
  const day = panel.querySelector<HTMLInputElement>('#dbg-day')!
  if (params.has('day')) world.uDay.value = Number(params.get('day') || 1)
  day.value = String(world.uDay.value)
  day.addEventListener('input', () => (world.uDay.value = Number(day.value)))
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
    if (e.code === 'Backquote') panel.hidden = !panel.hidden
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
