import { Euler, Quaternion, Vector3 } from 'three'
import { clamp, damp, smooth } from './math.ts'
import type { Sea } from '../ocean/spectrum.ts'

export interface Helm {
  thrust: number
  turn: number
  // Turbo held (0 or 1).
  boost?: number
}

// Local frame in metres, bow towards -Z. Stations run from transom to stem.
const probes: { x: number; z: number; weight: number }[] = []
for (const [z, halfBeam, weight] of [
  [5.55, 1.7, 0.94],
  [3.42, 1.86, 1.06],
  [1.18, 1.9, 1.1],
  [-1.18, 1.8, 1.1],
  [-3.42, 1.52, 1.06],
  [-5.55, 0.78, 0.94],
]) {
  for (const ratio of [-1, -0.39, 0.39, 1]) probes.push({ x: halfBeam * ratio, z, weight })
}
const area = probes.reduce((a, p) => a + p.weight, 0)
const momentX = probes.reduce((a, p) => a + p.weight * p.x * p.x, 0)
const momentZ = probes.reduce((a, p) => a + p.weight * p.z * p.z, 0)

// Keep the throttle, coasting and steering curves in their original units.
// World-space velocity (including the propeller wake) runs at the new pace.
export const speedScale = 1.75

export class Vessel {
  readonly position = new Vector3()
  readonly attitude = new Quaternion()
  private euler = new Euler(0, 0, 0, 'YXZ')
  speed = 8.6 * speedScale
  throttle = 0.54
  rudder = 0
  heading = 0
  yawRate = 0
  pitch = 0
  // Turbo, 0 to 1, smoothed: drives the push and every effect that sells it.
  boost = 0
  roll = 0
  heaveVelocity = 0
  private pitchRate = 0
  private rollRate = 0
  private drift = 0
  private level = 0
  private bowWater = 0
  private previousDepth = 0
  private carrier = 0
  private initialized = false
  private autoCruise = true
  // Stop and hold: the engine keeps the boat in place against the current.
  // The helm does nothing while holding.
  hold = false
  private anchor = 0
  impact = 0
  slam = 0
  bowContact = 0
  readonly course = new Vector3()

  // Integrate steering separately from buoyancy, so an unpowered boat still drifts.
  private advance(dt: number, control: Helm) {
    this.anchor = damp(this.anchor, this.hold ? 1 : 0, 1.6, dt)
    // Releasing the hold leaves the engine idle rather than resuming cruise,
    // so the boat does not lurch away from anyone still in the water.
    if (control.thrust !== 0 || this.hold) this.autoCruise = false
    const command = this.hold ? 0 : this.autoCruise ? 0.54 : control.thrust
    this.throttle = damp(this.throttle, command, command < this.throttle ? 3.8 : 2.4, dt)
    this.rudder = damp(this.rudder, this.hold ? 0 : control.turn, 4.8, dt)
    // Turbo: only going ahead; eases in fast and fades out slower.
    const wantBoost = !this.hold && (control.boost ?? 0) > 0 && this.throttle > 0.2 ? 1 : 0
    this.boost = damp(this.boost, wantBoost, wantBoost > this.boost ? 4.5 : 1.8, dt)
    const throttleForce = this.throttle * (this.throttle < 0 ? 3.7 : 6.9) * (1 + 0.9 * this.boost)
    // Running head-on into a wall of water spends forward momentum.
    const entryDrag =
      this.speed > 0 ? 0.47 * smooth(0.18, 0.48, this.pitch) + this.impact * 0.24 * this.bowContact : 0
    let pace = this.speed / speedScale
    const drag = entryDrag + (pace < 0 ? 0.108 : 0.034) * Math.abs(pace) + 0.132
    pace +=
      (throttleForce -
        pace * (drag + Math.abs(this.rudder) * 0.069) -
        this.pitch * Math.min(4, Math.abs(pace) * 0.64)) *
      dt
    pace *= Math.exp(-1.6 * this.anchor * dt)
    this.speed = pace * speedScale
    const steer = clamp(Math.abs(pace) / 7, 0.155, 1.15)
    this.yawRate = damp(this.yawRate, this.rudder * steer * 0.48 * (pace < -0.28 ? -1 : 1), 2.6, dt)
    this.heading += this.yawRate * dt
    const free = 1 - this.anchor
    this.drift = damp(this.drift, (-pace * this.yawRate * 0.24 - this.roll * 1.72) * free, 1.6, dt)
    const sine = Math.sin(this.heading),
      cosine = Math.cos(this.heading)
    this.course
      .set(
        pace * sine + this.drift * cosine - 0.23 * free,
        0,
        -pace * cosine + this.drift * sine + 0.47 * free,
      )
      .multiplyScalar(speedScale)
    this.position.addScaledVector(this.course, dt)
  }

  followWave(sea: Sea) {
    const p = this.position
    // Integrate the short-period heave in a frame riding the long wave. Its
    // vertical motion alone can exceed the local slamming speed limit.
    const carrier = sea.rogueHeight?.(p.x, p.z) ?? sea.rogue?.height(p.x, p.z) ?? 0
    const change = carrier - this.carrier
    this.carrier = carrier
    p.y += change
    this.level += change
    this.bowWater += change
  }

  step(dt: number, sea: Sea, control: Helm) {
    this.advance(dt, control)
    this.followWave(sea)
    const sn = Math.sin(this.heading),
      cs = Math.cos(this.heading)
    const p = this.position
    const steep = smooth(0, 18, Math.abs(this.carrier))
    let mean = 0,
      xx = 0,
      zz = 0,
      bow = 0
    for (const probe of probes) {
      const { x, z, weight } = probe
      const h = sea.height(p.x + cs * x - sn * z, p.z + sn * x + cs * z)
      mean += weight * h
      xx += weight * x * h
      zz += weight * z * h
      if (z < -5) bow += h * 0.25
    }
    const water = mean / area
    const planing = smooth(3, 12, this.speed / speedScale)
    const targetLevel = water - 0.153 + planing * 0.082
    const targetPitch = clamp(
      Math.atan(-zz / momentZ) * 0.94 + planing * 0.058 + this.boost * 0.05,
      -0.52 - 0.49 * steep,
      0.55 + 0.5 * steep,
    )
    const targetRoll = clamp(
      Math.atan(xx / momentX) * 0.76 - ((this.yawRate * this.speed) / speedScale) * 0.037,
      -0.72 - 0.24 * steep,
      0.72 + 0.24 * steep,
    )
    if (!this.initialized) {
      p.y = this.level = targetLevel
      this.pitch = targetPitch
      this.roll = targetRoll
      this.bowWater = bow
      this.previousDepth = bow - p.y - 5.55 * Math.sin(this.pitch)
      this.initialized = true
    }
    // Damped hydrostatic heave and pitch/roll moments. The falling hull is
    // gravity-limited, while entry into a steep face has a shorter response.
    const dtSafe = Math.max(0.001, dt)
    const rise = clamp((targetLevel - this.level) / dtSafe, -9, 9)
    const slammingSpeed = (bow - this.bowWater) / dtSafe - this.heaveVelocity - 5.55 * this.pitchRate
    this.bowWater = bow
    this.level = targetLevel
    const steps = Math.max(1, Math.ceil(dt * 100))
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      const submerged = targetLevel - p.y
      const lift = submerged * 88 + (rise * 0.69 - this.heaveVelocity) * 12.7
      this.heaveVelocity += clamp(lift, -9.81 - 13 * smooth(0.1, 1.2, -submerged), 38) * h
      this.heaveVelocity = clamp(this.heaveVelocity, -10.5, 8.5)
      p.y += this.heaveVelocity * h
      const deflection = targetPitch - this.pitch
      this.pitchRate += (deflection * 77 - this.pitchRate * 11.45) * h
      this.rollRate += ((targetRoll - this.roll) * 34 - this.rollRate * 6.1) * h
      this.pitch += this.pitchRate * h
      this.roll += this.rollRate * h
    }
    // A breaking crest can be much thinner than the waterplane. Limit
    // separation softly instead of extrapolating its speed into free flight.
    const separation = p.y - targetLevel
    if (separation > 0.54) {
      const excess = separation - 0.54
      const tension = 1 - Math.exp(-12 * dt * excess)
      p.y -= excess * tension
      this.heaveVelocity = damp(this.heaveVelocity, Math.min(rise, 0), tension * 22, dt)
    }
    // Extra displacement reserve for short-period breaking seas.
    if (p.y < targetLevel - 0.67) {
      p.y = targetLevel - 0.67
      this.heaveVelocity = Math.max(this.heaveVelocity, Math.min(4, rise * 0.55))
    }
    const depth = bow - p.y - 5.55 * Math.sin(this.pitch)
    const reentry = smooth(-0.97, 0.12, depth)
    this.bowContact = smooth(-1.4, -0.25, depth)
    this.slam = Math.max(
      0,
      smooth(1.9, 10, slammingSpeed) * reentry * smooth(0, 0.3, depth - this.previousDepth + 0.16),
    )
    this.impact = Math.max(this.slam, this.impact * Math.exp(-dt * 3.1))
    this.previousDepth = depth
    this.attitude.setFromEuler(this.euler.set(this.pitch, -this.heading, this.roll))
  }

  local(point: Vector3, x: number, y: number, z: number) {
    return point.set(x, y, z).applyQuaternion(this.attitude).add(this.position)
  }
}
