import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Sea } from '../src/ocean/spectrum.ts'
import { Archipelago, homeWaters, shoreFactor } from '../src/world/archipelago.ts'

const isle = { x: 0, z: 0, radius: 100, height: 40 }
const waters = new Archipelago([isle], 1, 0)

test('The lee of an island is calm, the open sea and the windward side are not', () => {
  assert.ok(waters.calm(300, 0) < 0.2, 'deep in the lee')
  assert.equal(waters.calm(-400, 0), 1, 'windward, beyond the shore')
  assert.equal(waters.calm(300, 600), 1, 'abeam, outside the shadow')
  assert.equal(waters.calm(2000, 0), 1, 'far downwind the sea has filled in again')
  // The shadow fades out gradually rather than ending at a wall.
  const steps = [200, 400, 500, 600, 700].map((x) => waters.calm(x, 0))
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] >= steps[i - 1])
})

test('Sea height in the lee varies far less than on open water', () => {
  const sea = new Sea()
  sea.update(30, 1 / 30)
  sea.shelter = (x, z) => waters.calm(x, z)
  const spread = (x0) => {
    const h = []
    for (let i = 0; i < 400; i++) h.push(sea.height(x0 + (i % 20) * 3.1, -30 + Math.floor(i / 20) * 3.1))
    const mean = h.reduce((a, b) => a + b, 0) / h.length
    return Math.sqrt(h.reduce((a, b) => a + (b - mean) ** 2, 0) / h.length)
  }
  const lee = spread(260)
  const open = spread(-700)
  assert.ok(lee < open * 0.35, `lee ${lee.toFixed(3)} vs open ${open.toFixed(3)}`)
})

test('A hull that runs into an island is pushed back to the shore and slowed', () => {
  const hull = { position: { x: 30, z: 0 }, speed: 10 }
  assert.equal(waters.collide(hull), true)
  assert.ok(Math.hypot(hull.position.x, hull.position.z) >= isle.radius * shoreFactor(isle, 0) * 0.92 - 1e-6)
  assert.ok(hull.speed < 10)
  const clear = { position: { x: 500, z: 0 }, speed: 10 }
  assert.equal(waters.collide(clear), false)
  assert.equal(clear.speed, 10)
})

test('The boat starts sheltered in the lee of the home island', () => {
  const home = homeWaters()
  assert.ok(home.calm(-57, -9.12) < 0.3)
  assert.equal(home.collide({ position: { x: -57, z: -9.12 }, speed: 1 }), false)
})

test('Sea stacks stand off the islands, clear of the start, and stop the boat', async () => {
  const { homeWaters } = await import('../src/world/archipelago.ts')
  const home = homeWaters()
  assert.ok(home.stacks.length >= 8, 'some stacks')
  for (const s of home.stacks) assert.ok(Math.hypot(s.x + 57, s.z + 9) > 70, 'clear of the start')
  const s = home.stacks[0]
  const hull = { position: { x: s.x + 1, z: s.z }, speed: 5 }
  assert.ok(home.collide(hull), 'hit')
  assert.ok(Math.hypot(hull.position.x - s.x, hull.position.z - s.z) >= s.r, 'pushed out of the rock')
  assert.ok(hull.speed < 5, 'slowed, nothing worse')
})
