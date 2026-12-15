import { PerspectiveCamera, Vector3 } from 'three'
import { clamp, damp } from './math.ts'
import type { Sea } from '../ocean/spectrum.ts'
import type { Vessel } from './vessel.ts'

const nearRange = 8.8
const farRange = 55
const zoomSpan = Math.log(farRange / nearRange)

export class Chase {
  readonly camera = new PerspectiveCamera(44, 1, 0.11, 1900)
  private target = new Vector3()
  // Straight behind the boat (yaw 0), a little above it, as in a
  // third-person game.
  private yaw = 0
  private tilt = 0.16
  private range = 18.65
  private currentYaw = this.yaw
  private currentTilt = this.tilt
  private currentRange = this.range
  private lift = 0
  private track = 0
  private height = 0
  private started = false
  // Seconds since the player last turned the camera; after a while at speed
  // it swings back behind the boat on its own.
  private idle = 0
  private baseFov = 44
  // Debug: extra downward look (rad) and extra distance, for trying a higher
  // three-quarter view like the toy-world reference. 0 keeps the default.
  viewTilt = 0
  viewRange = 1

  resize(aspect: number) {
    this.camera.aspect = aspect
    this.baseFov = this.camera.fov = clamp(44 + (1.45 - aspect) * 31, 44, 78)
    this.camera.updateProjectionMatrix()
  }

  pan(dx: number, dy: number) {
    this.idle = 0
    this.yaw -= dx * 0.0047
    this.tilt = clamp(this.tilt + dy * 0.0038, -0.179, 1.31)
  }

  // Equal distances along the ruler should give equal changes in magnification.
  get zoomRatio() {
    return Math.log(farRange / this.range) / zoomSpan
  }

  set zoomRatio(value: number) {
    this.range = clamp(farRange * Math.exp(-clamp(value, 0, 1) * zoomSpan), nearRange, farRange)
  }

  zoom(delta: number) {
    this.range = clamp(this.range * Math.exp(clamp(delta, -1, 1)), nearRange, farRange)
  }

  reset() {
    this.yaw = Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI
    this.tilt = 0.16
    this.range = 18.65
  }

  update(boat: Vessel, sea: Sea, dt: number) {
    const { camera, target } = this
    this.idle += dt
    if (this.idle > 2.5 && Math.abs(boat.speed) > 1) {
      const behind = Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI
      this.yaw = damp(this.yaw, behind, 0.8, dt)
    }
    this.currentYaw = damp(this.currentYaw, this.yaw, 19, dt)
    this.currentTilt = damp(this.currentTilt, this.tilt, 18, dt)
    this.currentRange = damp(this.currentRange, this.range, 11, dt)
    this.track = damp(this.track, boat.heading, 4.8, dt)
    const a = this.currentYaw - this.track
    // Turbo: the lens widens and the camera drops back a little, so speed
    // reads at a glance; eased by the boat's own smoothed boost.
    const kick = boat.boost
    const fov = this.baseFov + 14 * kick
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    const d = this.currentRange * this.viewRange * clamp(0.52 / camera.aspect, 1, 1.5) * (1 + 0.18 * kick)
    const tilt = Math.min(1.31, this.currentTilt + this.viewTilt)
    const dist = d * Math.cos(tilt)
    const x = boat.position.x + dist * Math.sin(a)
    const z = boat.position.z + dist * Math.cos(a)
    const carrier = sea.rogue?.height(boat.position.x, boat.position.z) ?? 0
    const base = boat.position.y - carrier
    if (!this.started) this.height = base
    this.height = damp(this.height, base, 5.7, dt)
    const targetY = carrier + 2.53 + 0.55 * this.height + 0.45 * base
    const cameraY = carrier + 2.53 + this.height * 0.81 + d * Math.sin(tilt)
    const floor = sea.height(x, z) + 1.04
    let safety = floor
    for (let i = 1; i <= 6; i++) {
      const t = i * 0.103
      const hill = sea.height(x + (boat.position.x - x) * t, z + (boat.position.z - z) * t)
      const clearance = (hill + 0.65 - t * targetY) / (1 - t)
      safety = Math.max(safety, clearance)
    }
    const extra = Math.max(0, safety - cameraY)
    this.lift = this.started ? damp(this.lift, extra, extra > this.lift ? 11 : 2.7, dt) : extra
    this.started = true
    target.set(boat.position.x, targetY, boat.position.z)
    camera.position.set(x, Math.max(floor, cameraY + this.lift), z)
    // A light buzz while boosting, like a toy motor at full tilt.
    if (kick > 0.01) {
      const t = performance.now() * 0.001
      camera.position.x += Math.sin(t * 37) * 0.035 * kick
      camera.position.y += Math.sin(t * 43 + 1.3) * 0.03 * kick
    }
    camera.lookAt(target)
  }
}
