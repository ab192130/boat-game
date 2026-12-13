import { smooth } from '../simulation/math.ts'

export interface Isle {
  x: number
  z: number
  // Radius of the island at the waterline, in metres.
  radius: number
  // Height of the highest point above the water.
  height: number
  lighthouse?: boolean
  // A small flashing navigation light, for islands without a lighthouse.
  beacon?: boolean
}

// Shared by the CPU (boat physics) and the surface shader. Keep in sync with
// `shelter()` in surface.vert.glsl.
export const MAX_ISLES = 4

// The lowest share of the open-sea swell that remains in the deepest lee.
const RESIDUAL = 0.15

// Calm water downwind of each island. Waves travel along `lee`, so the far
// side of an island from the incoming sea is sheltered.
export function shelter(isles: readonly Isle[], leeX: number, leeZ: number, x: number, z: number) {
  let s = 0
  for (const isle of isles) {
    const rx = x - isle.x
    const rz = z - isle.z
    const along = rx * leeX + rz * leeZ
    const across = Math.abs(rx * leeZ - rz * leeX)
    const length = isle.radius * 7
    const width = isle.radius * (1 + (along / length) * 0.6)
    const lee =
      smooth(-isle.radius * 0.3, isle.radius * 0.4, along) *
      (1 - smooth(length * 0.6, length, along)) *
      (1 - smooth(width * 0.75, width * 1.1, across))
    const near = 1 - smooth(isle.radius * 1.1, isle.radius * 1.6, Math.hypot(rx, rz))
    s = Math.max(s, lee, near)
  }
  return 1 - (1 - RESIDUAL) * s
}

export interface Hull {
  readonly position: { x: number; z: number }
  speed: number
}

export class Archipelago {
  readonly isles: Isle[]
  // Unit direction the storm waves travel in.
  readonly leeX: number
  readonly leeZ: number

  constructor(isles: Isle[], leeX: number, leeZ: number) {
    if (isles.length > MAX_ISLES) throw new Error(`At most ${MAX_ISLES} islands are supported`)
    const length = Math.hypot(leeX, leeZ)
    this.isles = isles
    this.leeX = leeX / length
    this.leeZ = leeZ / length
  }

  // 1 on open water, down to RESIDUAL in the deepest lee.
  calm(x: number, z: number) {
    return shelter(this.isles, this.leeX, this.leeZ, x, z)
  }

  // Keep the hull off the rocks: push it back to the shore and shed speed.
  collide(hull: Hull, clearance = 6) {
    let hit = false
    for (const isle of this.isles) {
      const dx = hull.position.x - isle.x
      const dz = hull.position.z - isle.z
      const distance = Math.hypot(dx, dz)
      const limit = isle.radius * 0.92 + clearance
      if (distance >= limit || distance === 0) continue
      hull.position.x = isle.x + (dx / distance) * limit
      hull.position.z = isle.z + (dz / distance) * limit
      hit = true
    }
    if (hit) hull.speed *= 0.6
    return hit
  }
}

// MVP layout. The boat starts in the lee of the home island; the storm comes
// from the west and the shelter island lies across 1.3 km of open water.
export function homeWaters() {
  return new Archipelago(
    [
      { x: -230, z: -20, radius: 120, height: 46, lighthouse: true },
      { x: -200, z: -1380, radius: 95, height: 34, beacon: true },
    ],
    1,
    0,
  )
}
