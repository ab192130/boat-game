import { Vector3, type Camera } from 'three'
import { clamp, randomStream, smooth } from '../simulation/math.ts'
import type { Vessel } from '../simulation/vessel.ts'
import type { Encounters } from '../simulation/encounters.ts'

type Noise = {
  filter: BiquadFilterNode
  gain: GainNode
  source: AudioBufferSourceNode
}

// All audio is generated locally. Stereo, slightly offset beds prevent
// the surf and the rain occupying the same space as the motor and thunder.
class Mixer {
  readonly context: AudioContext
  private readonly master: GainNode
  private readonly dry: AudioBuffer
  private readonly rumble: AudioBuffer
  private readonly rain: Noise
  private readonly gust: Noise
  private readonly wash: Noise
  private readonly hiss: Noise
  private readonly undertow: Noise
  // Fair-weather bed: water lapping at the hull and a soft high breeze.
  private readonly lap: Noise
  private readonly breeze: Noise
  private nextBird = 4
  // Turbo: toy steam-engine chuffs, faster the harder it pushes.
  private nextChuff = 0
  private boosted = false
  private readonly distant: GainNode
  private readonly calls: OscillatorNode[] = []
  private readonly below: StereoPannerNode
  private readonly motor: GainNode
  private readonly bow: StereoPannerNode
  private readonly stern: StereoPannerNode
  private readonly sky: StereoPannerNode
  private readonly right = new Vector3()
  private readonly offset = new Vector3()
  private readonly harmonics: OscillatorNode[] = []
  private readonly rand = randomStream(952)
  private lastImpact = -2
  constructor() {
    const ctx = (this.context = new AudioContext({ latencyHint: 'interactive' }))
    // Opening the system device can take hundreds of milliseconds. Prepare it
    // alongside the textures, but leave every source stopped until a gesture.
    if (ctx.state === 'running') void ctx.suspend()
    this.master = ctx.createGain()
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -14
    limiter.knee.value = 10
    limiter.ratio.value = 4
    limiter.attack.value = 0.003
    limiter.release.value = 0.36
    this.master.gain.value = 0
    this.master.connect(limiter).connect(ctx.destination)
    this.bow = ctx.createStereoPanner()
    this.stern = ctx.createStereoPanner()
    this.sky = ctx.createStereoPanner()
    this.below = ctx.createStereoPanner()
    for (const source of [this.bow, this.stern, this.sky, this.below]) source.connect(this.master)
    this.dry = ctx.createBuffer(2, ctx.sampleRate * 6, ctx.sampleRate)
    this.rumble = ctx.createBuffer(2, ctx.sampleRate * 6, ctx.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const white = this.dry.getChannelData(ch),
        brown = this.rumble.getChannelData(ch)
      let last = 0
      for (let i = 0; i < white.length; i++) {
        white[i] = this.rand() * 2 - 1
        last = last * 0.988 + white[i] * 0.069
        brown[i] = last
      }
      // Cross-fade the wrap point for the low-frequency layer.
      const jump = brown[brown.length - 1] - brown[0]
      for (let i = 0; i < 256; i++) brown[i] += jump * (1 - i / 256) ** 2
    }
    this.rain = this.noise(this.dry, 4210, 'bandpass', 0.52)
    this.gust = this.noise(this.rumble, 340, 'bandpass', 1.08)
    this.wash = this.noise(this.rumble, 114, 'lowpass', 0.7, this.stern)
    this.hiss = this.noise(this.dry, 1170, 'bandpass', 0.82, this.bow)
    this.undertow = this.noise(this.rumble, 77, 'lowpass', 1.14)
    this.lap = this.noise(this.rumble, 420, 'bandpass', 0.9, this.stern)
    this.breeze = this.noise(this.dry, 2600, 'bandpass', 0.35)
    this.distant = ctx.createGain()
    this.distant.gain.value = 0
    this.distant.connect(this.below)
    for (const gain of [1, 0.51, 0.14]) {
      const osc = ctx.createOscillator()
      const level = ctx.createGain()
      level.gain.value = gain
      osc.connect(level).connect(this.distant)
      this.calls.push(osc)
    }
    this.motor = ctx.createGain()
    this.motor.gain.value = 0
    this.motor.connect(this.stern)
    for (const volume of [0.3, 0.22, 0.11, 0.067, 0.039]) {
      const osc = ctx.createOscillator(),
        level = ctx.createGain()
      osc.frequency.value = 48
      level.gain.value = volume
      osc.connect(level).connect(this.motor)
      this.harmonics.push(osc)
    }
  }

  start() {
    for (const bed of [this.rain, this.gust, this.wash, this.hiss, this.undertow, this.lap, this.breeze])
      bed.source.start(0, this.rand() * 5)
    for (const osc of this.harmonics) osc.start()
    for (const osc of this.calls) osc.start()
  }

  private noise(
    buffer: AudioBuffer,
    frequency: number,
    type: BiquadFilterType,
    q: number,
    bus: AudioNode = this.master,
  ): Noise {
    const ctx = this.context
    const source = ctx.createBufferSource()
    const filter = ctx.createBiquadFilter()
    const gain = ctx.createGain()
    gain.gain.value = 0
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = q
    source.buffer = buffer
    source.loop = true
    source.connect(filter).connect(gain).connect(bus)
    return { filter, gain, source }
  }

  private hit(
    when: number,
    volume: number,
    frequency: number,
    decay: number,
    brightness = false,
    bus: AudioNode = this.sky,
  ) {
    const { source, filter, gain } = this.noise(
      brightness ? this.dry : this.rumble,
      frequency,
      'lowpass',
      1.1,
      bus,
    )
    const peak = when + Math.min(0.102, decay * 0.053)
    gain.gain.setValueAtTime(0.00001, when)
    gain.gain.exponentialRampToValueAtTime(volume, peak)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + decay)
    filter.frequency.setValueAtTime(frequency, peak)
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.41, when + decay)
    source.playbackRate.value = 0.77 + this.rand() * 0.31
    source.start(when, this.rand() * 5)
    source.stop(when + decay + 0.1)
    source.onended = () => {
      source.disconnect()
      filter.disconnect()
      gain.disconnect()
    }
  }

  update(
    t: number,
    boat: Vessel,
    storm: number,
    thunder: boolean,
    camera: Camera,
    strike: Vector3,
    event: Encounters,
    pressure: number,
    fair = 0,
  ) {
    const now = this.context.currentTime
    const foul = 1 - fair
    // Project the bow, engine and the last flash onto the listener's right
    // vector. Only the sources attached to the hull fall off with zoom.
    const ear = camera.position
    const right = this.right.set(1, 0, 0).applyQuaternion(camera.quaternion)
    const delta = this.offset
    // A distant descending call follows the same world-space track as the
    // animal. Keep the pressure wave separate from the engine and thunder.
    const { whale, rumble } = event
    const abyss = pressure > 0
    this.undertow.gain.gain.setTargetAtTime(0.79 * pressure + 0.64 * rumble, now, 0.16)
    this.undertow.filter.frequency.setTargetAtTime(abyss ? 64 : 74 + rumble * 98, now, 0.21)
    if (whale.visibility > 0) {
      delta.copy(whale.center).sub(ear)
      this.below.pan.setTargetAtTime(delta.normalize().dot(right) * 0.84, now, 0.19)
      const age = t % 17.3
      const pitch =
        77 - 26 * smooth(3.2, 9.7, age) + 3.6 * Math.sin(1.1 * age) + 0.61 * Math.sin(11.1 * age)
      const call = smooth(1.9, 4.7, age) * (1 - smooth(6.4, 11.2, age))
      for (const [i, osc] of this.calls.entries()) {
        osc.frequency.setTargetAtTime(pitch * (i + 1) + i * 0.84, now, 0.093)
      }
      this.distant.gain.setTargetAtTime(0.059 * call * whale.visibility, now, 0.29)
    } else this.distant.gain.setTargetAtTime(0, now, 0.13)
    boat.local(delta, 0, 0.85, -5.4).sub(ear)
    const front = clamp(32 / (10 + delta.length()), 0.39, 1.54)
    this.bow.pan.setTargetAtTime(clamp(delta.normalize().dot(right) * 1.72, -0.81, 0.81), now, 0.081)
    boat.local(delta, 0, 0.35, 4.7).sub(ear)
    const rear = clamp(25 / (9 + delta.length()), 0.3, 1.54)
    this.stern.pan.setTargetAtTime(clamp(delta.normalize().dot(right) * 1.72, -0.81, 0.81), now, 0.081)
    if (thunder)
      this.sky.pan.setTargetAtTime(
        delta.copy(strike).sub(ear).normalize().dot(right) * 0.65,
        now,
        0.015,
      )
    const speed = smooth(0, 12, Math.abs(boat.speed))
    const thrust = Math.abs(boat.throttle)
    const impact = boat.impact
    const wave = clamp(0.08 * Math.abs(boat.heaveVelocity), 0, 1)
    const wind =
      0.48 +
      0.21 * storm +
      0.15 * Math.sin(t * 0.77) +
      0.09 * Math.sin(t * 1.91) +
      0.09 * wave +
      0.54 * rumble
    this.rain.gain.gain.setTargetAtTime((0.059 + 0.075 * wind) * foul, now, 0.26)
    this.gust.gain.gain.setTargetAtTime((0.18 + 0.25 * wind) * (0.08 + 0.92 * foul), now, 0.44)
    // Calm day: slow lapping in swell rhythm and a faint breeze.
    const swell = 0.5 + 0.5 * Math.sin(t * 0.9) * Math.sin(t * 0.37 + 1)
    this.lap.gain.gain.setTargetAtTime(fair * (0.05 + 0.11 * swell * swell), now, 0.35)
    this.lap.filter.frequency.setTargetAtTime(300 + 260 * swell, now, 0.4)
    this.breeze.gain.gain.setTargetAtTime(fair * (0.012 + 0.01 * Math.sin(t * 0.21)), now, 0.8)
    if (fair > 0.5 && t >= this.nextBird) {
      this.nextBird = t + 5 + this.rand() * 9
      this.bird(now, (this.rand() * 2 - 1) * 0.7)
    }
    this.gust.filter.frequency.setTargetAtTime(132 + 487 * wind, now, 0.39)
    this.wash.gain.gain.setTargetAtTime((0.24 + 0.27 * wave + 0.29 * impact) * rear * (0.35 + 0.65 * foul), now, 0.157)
    // Bow hiss: kept low so motion reads without a constant white-noise bed.
    this.hiss.gain.gain.setTargetAtTime(
      (0.012 + 0.11 * impact + 0.035 * speed * boat.bowContact) * front * (0.4 + 0.6 * foul),
      now,
      0.095,
    )
    this.hiss.filter.frequency.setTargetAtTime(760 + 900 * impact + speed * 260, now, 0.095)
    const boost = boat.boost
    const hz = 31 + thrust * 29 + speed * 9 + boost * 22 + Math.sin(t * 9) * 0.34
    this.motor.gain.setTargetAtTime((0.052 + speed * 0.052 + thrust * 0.058 + boost * 0.05) * rear, now, 0.21)
    // Stylised turbo: a soft "whoomp" as it kicks in, then quick puffy chuffs
    // in time with the smoke from the funnel, rising in pace with the boost.
    if (boost > 0.35 && !this.boosted) {
      this.boosted = true
      this.hit(now, 0.32 * rear, 420, 0.55, false, this.stern)
      this.hit(now + 0.02, 0.12 * rear, 1900, 0.35, true, this.stern)
    } else if (boost < 0.1) this.boosted = false
    if (boost > 0.2 && t >= this.nextChuff) {
      this.nextChuff = t + 0.3 - 0.16 * boost
      this.hit(now, (0.05 + 0.08 * boost) * rear, 1300 + this.rand() * 300, 0.16, true, this.stern)
    }
    for (let i = 0; i < this.harmonics.length; i++) {
      this.harmonics[i].frequency.setTargetAtTime(hz * (i + 1) + i * 0.263, now, 0.28)
    }
    if (boat.slam > 0.265 && t - this.lastImpact > 0.51) {
      this.lastImpact = t
      this.hit(now, 0.64 * boat.slam * front, 155, 1.18, false, this.bow)
      this.hit(now + 0.032, 0.47 * boat.slam * front, 2461, 1.98, true, this.bow)
    }
    if (thunder) {
      this.hit(now, 1.31, 190, 2.1)
      this.hit(now + 0.048, 0.48, 1147, 1.46, true)
      for (let i = 0; i < 10; i++) {
        this.hit(
          now + 0.16 + i * 0.297 + this.rand() * 0.17,
          (1 - i * 0.075) * 1.38,
          59 + this.rand() * 62,
          2.17 + this.rand() * 3.8,
        )
      }
    }
  }

  // A distant seabird: two or three soft descending whistles.
  private bird(when: number, pan: number) {
    const ctx = this.context
    const out = ctx.createStereoPanner()
    out.pan.value = pan
    out.connect(this.master)
    const calls = 2 + Math.floor(this.rand() * 2)
    for (let i = 0; i < calls; i++) {
      const start = when + i * (0.22 + this.rand() * 0.08)
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      const pitch = 1900 + this.rand() * 500
      osc.frequency.setValueAtTime(pitch, start)
      osc.frequency.exponentialRampToValueAtTime(pitch * 0.62, start + 0.18)
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.018, start + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2)
      osc.connect(gain).connect(out)
      osc.start(start)
      osc.stop(start + 0.22)
      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
      }
    }
    setTimeout(() => out.disconnect(), 2000)
  }

  fade(active: boolean) {
    const now = this.context.currentTime
    this.master.gain.setTargetAtTime(active ? 0.56 : 0, now, active ? 0.175 : 0.055)
  }
}

export class StormAudio {
  private mix?: Mixer
  private started = false
  private running = false
  private muted = false
  private paused = false
  private nextThunder = Infinity

  constructor() {
    this.prepare()
  }

  private prepare() {
    if (!window.AudioContext) return
    try {
      this.mix ??= new Mixer()
    } catch {
      // Some browsers only allow creating an audio device from user input.
      // A failed sound device should never prevent navigation.
    }
  }

  unlock() {
    if (this.muted) return
    if (!this.mix) this.prepare()
    if (!this.mix) return
    if (!this.started) {
      this.mix.start()
      this.started = true
    }
    this.sync()
  }
  toggle() {
    this.muted = !this.muted
    this.unlock()
    this.sync()
    return !this.muted
  }
  pause(value: boolean) {
    this.paused = value
    this.sync()
  }
  private sync() {
    if (!this.mix || !this.started) return
    const active = !this.paused && !this.muted
    if (active !== this.running) {
      this.mix.fade(active)
      this.running = active
    }
    if (this.paused && this.mix.context.state === 'running') void this.mix.context.suspend()
    if (!this.paused && this.mix.context.state !== 'running') void this.mix.context.resume()
  }
  update(
    t: number,
    boat: Vessel,
    weather: number,
    delay: number,
    camera: Camera,
    strike: Vector3,
    event: Encounters,
    pressure: number,
    fair = 0,
  ) {
    // The user may unlock audio between a flash and its delayed arrival.
    // Simulation time also preserves the delay while the game is paused.
    if (delay > 0) this.nextThunder = t + delay
    const thunder = t >= this.nextThunder
    if (thunder) this.nextThunder = Infinity
    if (this.started && !this.paused)
      this.mix?.update(t, boat, weather, thunder, camera, strike, event, pressure, fair)
  }
}
