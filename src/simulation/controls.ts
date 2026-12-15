import { touchControls } from './touch.ts'
import { clamp } from './math.ts'
import type { Chase } from './camera.ts'
import type { Helm } from './vessel.ts'
import type { StormAudio } from '../atmosphere/audio.ts'
import type { Lightning } from '../atmosphere/lightning.ts'

let messageTimer = 0
export function notify(text: string, duration = 1800) {
  const notice = document.getElementById('notice')!
  clearTimeout(messageTimer)
  notice.innerText = text
  notice.classList.toggle('visible', Boolean(text))
  if (duration) messageTimer = window.setTimeout(() => notice.classList.remove('visible'), duration)
}

const instructions = [
  'W Accelerate · Shift Turbo · S Slow down or reverse · A / D Steer',
  'Click to steer the view with the mouse · Esc Release mouse',
  'Drag also looks around · Scroll to zoom · R Reset view',
  'Space Pause · M Sound · L Lightning',
  'E Rare encounters · F Fullscreen · H Close help',
].join('\n')
const encountersKey = 'storm-passage.encounters'
const turboParam = new URLSearchParams(location.search).has('turbo')

export function initialEncounters(options: URLSearchParams) {
  const override = options.get('event')
  if (override === 'off' || override === 'on') return override === 'on'
  try {
    return localStorage.getItem(encountersKey) !== 'off'
  } catch {
    return true
  }
}

function saveEncounters(enabled: boolean) {
  try {
    localStorage.setItem(encountersKey, enabled ? 'on' : 'off')
  } catch {
    // Storage can be blocked on private or offline pages.
  }
  const url = new URL(location.href)
  if (!url.searchParams.has('event')) return
  // A deliberate in-game choice supersedes the incoming link.
  url.searchParams.delete('event')
  try {
    history.replaceState(history.state, '', url)
  } catch {
    // Some browsers disallow changing file URLs.
  }
}

type Pointer = { x: number; y: number }

export class Controls {
  readonly helm: Helm = { thrust: 0, turn: 0 }
  private readonly keys = new Set<string>()
  private readonly fingers = new Map<number, Pointer>()
  private readonly touch?: ReturnType<typeof touchControls>
  private hidden = false
  private stopped = false
  private help = false
  private drawUntil = 0
  private lastCursor = 0

  private readonly encounterSwitch = document.querySelector<HTMLInputElement>('#encounters')!

  get encounters() {
    return this.encounterSwitch.checked
  }

  constructor(
    canvas: HTMLCanvasElement,
    camera: Chase,
    sound: StormAudio,
    storm: Lightning,
    encounters: boolean,
  ) {
    const wake = () => {
      this.drawUntil = performance.now() + 690
      canvas.classList.remove('idle')
      clearTimeout(this.lastCursor)
      this.lastCursor = window.setTimeout(() => canvas.classList.add('idle'), 2000)
    }
    const settings = document.getElementById('settings')!
    const button = document.getElementById('settings-button')!
    const panel = document.getElementById('settings-panel')!
    const showSettings = (open: boolean) => {
      panel.hidden = !open
      button.setAttribute('aria-expanded', String(open))
    }
    button.addEventListener('click', () => {
      showSettings(panel.hidden)
      if (panel.hidden) canvas.focus({ preventScroll: true })
    })
    const dismiss = (event: Event) => {
      if (!panel.hidden && !settings.contains(event.target as Node)) showSettings(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    this.encounterSwitch.checked = encounters
    const changed = () => {
      saveEncounters(this.encounters)
      wake()
      if (panel.hidden) notify(this.encounters ? 'Rare encounters on' : 'Rare encounters off')
    }
    this.encounterSwitch.addEventListener('change', changed)
    wake()
    if (
      matchMedia('(pointer: coarse)').matches ||
      new URLSearchParams(location.search).get('controls') === 'touch'
    ) {
      this.touch = touchControls(camera, () => sound.unlock(), wake)
    }
    const resetCamera = () => {
      camera.reset()
      this.touch?.sync()
    }
    const clear = () => {
      this.keys.clear()
      this.fingers.clear()
      this.touch?.clear()
    }
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden
      clear()
      sound.pause(this.paused)
      wake()
    })
    window.addEventListener('blur', clear)
    window.addEventListener('resize', wake)
    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const key = event.code
      if (key === 'Space' && settings.contains(event.target as Node)) return
      if (key === 'Escape' && !panel.hidden) {
        showSettings(false)
        canvas.focus({ preventScroll: true })
        return
      }
      if (
        ![
          'KeyW',
          'ShiftLeft',
          'ShiftRight',
          'KeyA',
          'KeyS',
          'KeyD',
          'KeyR',
          'KeyF',
          'KeyH',
          'KeyE',
          'KeyL',
          'KeyM',
          'Space',
          'ArrowUp',
          'ArrowLeft',
          'ArrowRight',
          'ArrowDown',
          'Escape',
        ].includes(key)
      )
        return
      if (key !== 'Escape') event.preventDefault()
      this.keys.add(key)
      if (event.repeat) return
      wake()
      if (key !== 'KeyM' && key !== 'Escape' && key !== 'KeyE') sound.unlock()
      if (key !== 'KeyH') {
        if (this.help) notify('')
        this.help = false
      }
      switch (key) {
        case 'KeyE':
          this.encounterSwitch.checked = !this.encounters
          changed()
          break
        case 'KeyH':
          this.help = !this.help
          notify(this.help ? instructions : '', 0)
          break
        case 'KeyF':
          if (document.fullscreenElement) void document.exitFullscreen()
          else if (document.fullscreenEnabled)
            void document.documentElement
              .requestFullscreen()
              .catch(() => notify('Fullscreen is unavailable.'))
          else notify('Use your browser’s fullscreen mode.')
          break
        case 'KeyR':
          resetCamera()
          break
        case 'KeyM':
          notify(sound.toggle() ? 'Sound on' : 'Sound off')
          break
        case 'KeyL':
          storm.enabled = !storm.enabled
          notify(storm.enabled ? 'Lightning on' : 'Lightning off')
          break
        case 'Space':
          this.stopped = !this.stopped
          sound.pause(this.paused)
          notify(this.stopped ? 'Paused · Press Space to resume' : '')
          break
      }
    })
    window.addEventListener('keyup', (event) => this.keys.delete(event.code))
    // Mouse look as in third-person games: a click captures the mouse and
    // moving it turns the camera, no button held. Not while the debug panel
    // is open, so the mouse stays free for its sliders.
    const debugOpen = () => document.getElementById('debug')?.hidden === false
    canvas.addEventListener('pointerdown', (e) => {
      wake()
      sound.unlock()
      canvas.focus({ preventScroll: true })
      if (document.pointerLockElement === canvas) return
      if (e.pointerType === 'mouse' && e.button === 0 && !debugOpen() && canvas.requestPointerLock) {
        void canvas.requestPointerLock()?.catch(() => {})
      }
      canvas.setPointerCapture(e.pointerId)
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    canvas.addEventListener('pointermove', (e) => {
      wake()
      if (document.pointerLockElement === canvas) {
        camera.pan(e.movementX, e.movementY)
        return
      }
      const p = this.fingers.get(e.pointerId)
      if (!p) return
      const x = e.clientX,
        y = e.clientY
      if (this.fingers.size === 2) {
        for (const [id, b] of this.fingers)
          if (id !== e.pointerId) {
            const old = Math.max(1, Math.hypot(b.x - p.x, b.y - p.y))
            const dist = Math.max(1, Math.hypot(b.x - x, b.y - y))
            camera.zoom(Math.log(old / dist))
            this.touch?.sync()
          }
      } else {
        camera.pan(x - p.x, y - p.y)
      }
      p.x = x
      p.y = y
    })
    const release = (e: PointerEvent) => {
      this.fingers.delete(e.pointerId)
    }
    canvas.addEventListener('pointerup', release)
    canvas.addEventListener('pointercancel', release)
    canvas.addEventListener('lostpointercapture', release)
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    // Opening the debug panel hands the mouse back.
    new MutationObserver(() => {
      if (debugOpen() && document.pointerLockElement) document.exitPointerLock()
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] })
    canvas.addEventListener(
      'wheel',
      (e) => {
        wake()
        camera.zoom(e.deltaY * (e.deltaMode === 1 ? 0.037 : 0.00125))
        this.touch?.sync()
        e.preventDefault()
      },
      { passive: false },
    )
  }

  get paused() {
    return this.stopped || this.hidden
  }
  get needsDraw() {
    return !this.paused || performance.now() < this.drawUntil
  }

  sample() {
    const held = (key: string, arrow: string) => Number(this.keys.has(key) || this.keys.has(arrow))
    this.helm.thrust = clamp(
      held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown') + (this.touch?.helm.thrust ?? 0),
      -1,
      1,
    )
    this.helm.turn = clamp(
      held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft') + (this.touch?.helm.turn ?? 0),
      -1,
      1,
    )
    // ?turbo holds the turbo on, for screenshots.
    this.helm.boost = Number(this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || turboParam)
    return this.helm
  }
}
