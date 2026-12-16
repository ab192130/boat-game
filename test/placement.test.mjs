import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomStream } from '../src/simulation/math.ts'
import { placeIsland } from '../src/world/placement.ts'

const isle = { x: 100, z: -50, radius: 120, height: 46 }

test('Island dressing is plain data on the island, the same every time', () => {
  const a = placeIsland(isle, randomStream(7), () => 2, 0)
  const b = placeIsland(isle, randomStream(7), () => 2, 0)
  assert.deepEqual(a, b, 'deterministic for a seed')
  for (const kind of ['rock', 'palm', 'tree', 'bush', 'flowers'])
    assert.ok(a.some((p) => p.kind === kind), `has ${kind}`)
  for (const p of a) {
    // shoreFactor can push the coast out a little; nothing floats off at sea.
    assert.ok(Math.hypot(p.x - isle.x, p.z - isle.z) < isle.radius * 1.2, `${p.kind} on the island`)
    assert.ok(p.scale > 0 && p.variant >= 0 && p.variant < 1)
    assert.ok(p.y <= 2, 'pivot on or just under the ground')
  }
})
