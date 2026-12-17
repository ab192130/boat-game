import { TAU } from '../simulation/math.ts'
import { type Isle, shoreFactor } from './archipelago.ts'

// Where each island prop stands, as plain data. The renderers in props.ts
// decide what each kind looks like (procedural placeholders today, real
// models later), so the dressing rules here never change when art does.
// See docs/asset-spec.md for the sizes and pivots every kind assumes.

export type PropKind = 'rock' | 'mossy' | 'palm' | 'tree' | 'bush' | 'flowers' | 'driftwood' | 'shells' | 'stack'

export interface Placement {
  kind: PropKind
  // Pivot on the ground, at the root of the prop.
  x: number
  y: number
  z: number
  // Turn about the vertical; for palms, the bearing the trunk leans towards
  // (0 = +z, as polar() in foliage.ts).
  yaw: number
  // Uniform scale. Rocks: model units. Palms and trees: height in metres.
  // Bushes: leaf length in metres. Flowers: 1. Driftwood: length in metres.
  scale: number
  // Palms only: sideways offset of the crown as a fraction of the height.
  lean: number
  // 0..1, picks one of the kind's variants.
  variant: number
}

export function placeIsland(
  isle: Isle,
  rand: () => number,
  groundAt: (x: number, z: number) => number,
  windAngle: number,
  sandAt: (x: number, z: number) => boolean = () => true,
): Placement[] {
  const list: Placement[] = []
  const R = isle.radius
  // r is a fraction of the island radius, measured along this bearing's own
  // coastline, so props follow the bays and headlands. Angle 0 faces the wind.
  const at = (angle: number, r: number) => {
    const a = windAngle + angle
    const d = r * shoreFactor(isle, a)
    return [isle.x + Math.cos(a) * d, isle.z + Math.sin(a) * d]
  }
  const put = (kind: PropKind, x: number, z: number, scale: number, sink = 0, yaw = rand() * TAU, lean = 0) =>
    list.push({ kind, x, y: groundAt(x, z) - sink, z, yaw, scale, lean, variant: rand() })
  // Slow patchy density, 0..1: bushes gather in thickets with open meadow
  // between them instead of an even carpet.
  const thicket = (x: number, z: number) =>
    Math.min(1, Math.max(0, 0.5 + 0.55 * Math.sin(x * 0.045 + Math.sin(z * 0.06) * 1.7) * Math.sin(z * 0.05 - Math.sin(x * 0.07) * 1.3)))
  // Keep solid props inside the hull's collision circle (0.92 R).
  const inside = (r: number) => Math.min(r, R * 0.86)

  // 1. One dominant rock mass, off-centre on the windward side.
  const heroAngle = (rand() - 0.5) * 0.9
  const heroR = R * (0.45 + rand() * 0.15)
  for (let k = 0; k < 6; k++) {
    const [x, z] = at(heroAngle + (rand() - 0.5) * 0.35, inside(heroR + (rand() - 0.5) * R * 0.18))
    const scale = R * (k === 0 ? 0.42 : 0.16 + rand() * 0.14)
    put(rand() < 0.3 ? 'mossy' : 'rock', x, z, scale, (0.2 + rand() * 0.12) * scale)
  }
  // 2. Two secondary groups to the sides.
  for (const side of [-1, 1]) {
    const angle = side * (1.1 + rand() * 0.6)
    const r = R * (0.55 + rand() * 0.2)
    for (let k = 0; k < 4; k++) {
      const [x, z] = at(angle + (rand() - 0.5) * 0.25, inside(r + (rand() - 0.5) * R * 0.12))
      const scale = R * (k === 0 ? 0.16 : 0.06 + rand() * 0.05)
      put('rock', x, z, scale, (0.25 + rand() * 0.1) * scale)
    }
  }
  // 3. Small scattered stones along the shore.
  for (let k = 0; k < 10; k++) {
    const [x, z] = at(rand() * TAU, inside(R * (0.68 + rand() * 0.2)))
    const scale = R * (0.01 + rand() * 0.015)
    put('rock', x, z, scale, 0.35 * scale)
  }
  // Beach litter: pebbles and bleached driftwood scattered over the sand,
  // so the beach is not an empty band.
  for (let k = 0; k < 24; k++) {
    const [x, z] = at(rand() * TAU, R * (0.74 + rand() * 0.13))
    const scale = R * (0.014 + rand() * 0.016)
    put('rock', x, z, scale, 0.3 * scale)
  }
  // A sparse sprinkle of pebbles over the sand.
  for (let k = 0; k < 900; k++) {
    const [x, z] = at(rand() * TAU, R * (0.66 + Math.sqrt(rand()) * 0.23))
    if (groundAt(x, z) < 0.1 || !sandAt(x, z)) continue // under the water, or up on the grass
    put('shells', x, z, 0.8 + rand() * 0.6, 0.05)
  }
  for (let k = 0; k < 6; k++) {
    const [x, z] = at(0.6 + rand() * (TAU - 1.2), R * (0.75 + rand() * 0.1))
    put('driftwood', x, z, 8 + rand() * 6, 0.1)
  }
  // 4. Palm clumps on the sheltered side, where sand meets grass, each
  // trunk grounded with undergrowth.
  const clumps = 2 + Math.floor(rand() * 2)
  for (let c = 0; c < clumps; c++) {
    const angle = Math.PI + (rand() - 0.5) * 2.2
    const r = R * (0.58 + rand() * 0.12)
    const count = 2 + Math.floor(rand() * 3)
    for (let k = 0; k < count; k++) {
      const [x, z] = at(angle + (rand() - 0.5) * 0.18, r + (rand() - 0.5) * R * 0.1)
      put('palm', x, z, 18 + rand() * 9, 0, rand() * TAU, 0.08 + rand() * 0.2)
      for (let b = 0; b < 2; b++) put('bush', x + (rand() - 0.5) * 9, z + (rand() - 0.5) * 9, 1.6 + rand() * 1.6, 0.2)
    }
  }
  // 5. Undergrowth at the foot of the rock masses.
  for (let k = 0; k < 14; k++) {
    const [x, z] = at(heroAngle + (rand() - 0.5) * 1.6, R * (0.25 + rand() * 0.4))
    put('bush', x, z, 1.6 + rand() * 1.8, 0.2)
  }
  // 6. Beach palms on the sand, leaning out over the water, all round
  // except the exposed windward face.
  const beachPalms = 6 + Math.floor(rand() * 3)
  for (let k = 0; k < beachPalms; k++) {
    const angle = 0.9 + ((k + rand() * 0.6) / beachPalms) * (TAU - 1.8)
    const [x, z] = at(angle, R * (0.72 + rand() * 0.08))
    put('palm', x, z, 16 + rand() * 9, 0, Math.atan2(x - isle.x, z - isle.z), 0.25 + rand() * 0.2)
  }
  // 7. Round-crowned trees: the middle layer that gives the island a
  // silhouette from the sea, kept to the inner meadow.
  for (let k = 0; k < 34; k++) {
    const [x, z] = at(rand() * TAU, R * (0.08 + Math.sqrt(rand()) * 0.46))
    if (rand() > 0.35 + thicket(x, z)) continue
    put('tree', x, z, 12 + rand() * 11)
  }
  // 8. Leafy bushes in thickets, larger in their hearts, thinning towards
  // the beach, with flower patches in the open meadow between them.
  for (let k = 0; k < 900; k++) {
    const r = 0.1 + Math.sqrt(rand()) * 0.57
    const [x, z] = at(rand() * TAU, R * r)
    const d = thicket(x, z) * (1 - 0.6 * Math.max(0, (r - 0.55) / 0.12))
    if (rand() > 0.2 + 0.8 * d) {
      if (rand() < 0.06) put('flowers', x, z, 1, 0.1)
      continue
    }
    put('bush', x, z, (1.4 + rand() * 1.6) * (0.7 + 0.8 * d), 0.2)
  }
  return list
}
