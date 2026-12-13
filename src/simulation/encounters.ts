import { Vector3 } from 'three'
import type { RogueWave } from '../ocean/rogue.ts'
import { randomStream, smooth, TAU } from './math.ts'

// Translate the sampling grid with the current. A fixed coordinate in the
// moving grid always describes the same animal. The observer only selects
// which cell to draw, never a destination or a time of arrival.
const habitat = {
  whale: { span: 770, jitter: 0.2, near: 96, far: 184, depth: 20, speed: 8.7 },
  jellyfish: { span: 540, jitter: 0.23, near: 80, far: 139, depth: 7, speed: 1.52 },
  abyss: { span: 1060, jitter: 0.12, near: 259, far: 396, depth: 182, speed: 0 },
}
type FieldKind = keyof typeof habitat

export class OffshoreField {
  readonly center = new Vector3()
  angle = 0
  visibility = 0
  private readonly kind: FieldKind
  private readonly seed: number
  private readonly dx: number
  private readonly dz: number
  private readonly course: number
  private readonly cos: number
  private readonly sin: number
  private i = NaN
  private j = NaN
  private x = 0
  private z = 0
  private phase = 0

  constructor(kind: FieldKind, seed: number) {
    this.kind = kind
    this.seed = seed
    const rand = randomStream(seed)
    this.dx = rand() * habitat[kind].span
    this.dz = rand() * habitat[kind].span
    this.course = rand() * TAU
    this.cos = Math.cos(this.course)
    this.sin = Math.sin(this.course)
  }

  sample(t: number, observer: Vector3) {
    const { span, jitter, near, far, depth, speed } = habitat[this.kind]
    const offsetX = this.dx + this.cos * speed * t
    const offsetZ = this.dz - this.sin * speed * t
    const i = Math.floor((observer.x - offsetX) / span)
    const j = Math.floor((observer.z - offsetZ) / span)
    // All fades reach zero before the cell boundary. No list of visited
    // cells is necessary, even on a long or looping voyage.
    if (i !== this.i || j !== this.j) {
      this.i = i
      this.j = j
      const rand = randomStream(
        this.seed ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ 0x9e3779b9,
      )
      this.x = (i + 0.5 + (rand() * 2 - 1) * jitter) * span
      this.z = (j + 0.5 + (rand() * 2 - 1) * jitter) * span
      this.phase = rand() * TAU
    }
    const phase = this.phase + t * 0.089
    const whale = this.kind === 'whale'
    const drift = whale ? 14 * Math.sin(phase) : 0
    this.center.set(
      this.x + offsetX - this.sin * drift,
      -depth + (whale ? 2.3 * Math.sin(phase * 1.71) : 0),
      this.z + offsetZ - this.cos * drift,
    )
    this.angle = whale
      ? this.course + Math.atan2(14 * 0.089 * Math.cos(phase), speed)
      : this.course + this.phase
    const distance = Math.hypot(observer.x - this.center.x, observer.z - this.center.z)
    this.visibility = 1 - smooth(near, far, distance)
  }
}

export class Encounters {
  readonly whale: OffshoreField
  readonly jellyfish: OffshoreField
  readonly abyss: OffshoreField
  private readonly wave: RogueWave
  private active: boolean
  rumble = 0
  // 0 = storm, 1 = fair day: no rogue wave (nor its roar) in calm weather.
  fair = 0

  constructor(wave: RogueWave, seed: number, enabled = true) {
    const rand = randomStream(seed)
    this.active = enabled
    this.wave = wave
    wave.setWeather(rand() * 0x100000000)
    this.whale = new OffshoreField('whale', rand() * 0x100000000)
    this.jellyfish = new OffshoreField('jellyfish', rand() * 0x100000000)
    this.abyss = new OffshoreField('abyss', rand() * 0x100000000)
  }

  get enabled() {
    return this.active
  }

  setEnabled(enabled: boolean) {
    this.active = enabled
    if (enabled) return
    this.wave.amplitude = this.rumble = 0
    this.whale.visibility = this.jellyfish.visibility = this.abyss.visibility = 0
  }

  update(time: number, observer: Vector3) {
    if (!this.enabled) return
    this.rumble = this.wave.update(time, observer.x, observer.z) * (1 - this.fair)
    this.wave.amplitude *= 1 - this.fair
    this.whale.sample(time, observer)
    this.jellyfish.sample(time, observer)
    this.abyss.sample(time, observer)
  }
}
