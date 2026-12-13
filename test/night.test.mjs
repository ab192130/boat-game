import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Sea } from '../src/ocean/spectrum.ts'
import { Vessel } from '../src/simulation/vessel.ts'
import { Night, nightRules, nightWrecks, wreckTargets } from '../src/simulation/night.ts'
import { homeWaters } from '../src/world/archipelago.ts'

const home = (x, z) => Math.hypot(x, z) < 100
const open = (x, z) => Math.hypot(x, z) > 300
const wreck = () => wreckTargets(0, -700)
const hull = (x, z, hold = false, speed = 0) => ({ position: { x, z }, speed, hold })
const run = (night, h, seconds, dt = 0.1) => {
  for (let t = 0; t < seconds; t += dt) night.update(dt, h)
}

test('The night does not end at the start, inside the home lee', () => {
  const night = new Night(wreck(), home, open)
  run(night, hull(0, 0), 20)
  assert.equal(night.state, 'night')
})

test('Holding next to the wreck takes people aboard first, then cargo, until the deck is full', () => {
  const night = new Night(wreck(), home, open)
  const h = hull(0, -700, true)
  run(night, h, 2.9)
  assert.equal(night.aboard.length, 0, 'first one still climbing')
  run(night, h, 30)
  assert.equal(night.aboard.length, nightRules.deck)
  assert.equal(night.aboard.filter((t) => t.kind === 'person').length, 3)
  assert.equal(night.targets.filter((t) => t.fate === 'water').length, 2)
})

test('Nobody boards while the boat is moving or not holding', () => {
  const night = new Night(wreck(), home, open)
  run(night, hull(0, -700, false), 20)
  run(night, hull(0, -700, true, 5), 20)
  assert.equal(night.aboard.length, 0)
})

test('Letting go mid-climb leaves that person in the water, to be taken later', () => {
  const night = new Night(wreck(), home, open)
  run(night, hull(0, -700, true), 1.5)
  assert.ok(night.boarding)
  run(night, hull(0, -700, false), 0.2)
  assert.equal(night.boarding, null)
  assert.equal(night.targets.filter((t) => t.fate === 'water').length, 6)
})

test('Paused time advances nothing', () => {
  const night = new Night(wreck(), home, open)
  run(night, hull(0, -700, true), 1)
  const { clock, progress } = night
  night.update(0, hull(0, -700, true))
  assert.equal(night.clock, clock)
  assert.equal(night.progress, progress)
})

test('Returning home ends the night; those left in the water are lost', () => {
  const night = new Night(wreck(), home, open)
  run(night, hull(0, -700, true), 8)
  run(night, hull(0, -400), 1)
  run(night, hull(0, -50), 1)
  assert.equal(night.state, 'home')
  const r = night.result()
  assert.equal(r.people + r.crates, 2)
  assert.equal(r.lost, 3 - r.people)
})

test('Coming home empty-handed does not end the night', () => {
  const night = new Night(wreck(), home, open)
  run(night, hull(0, -400), 1)
  run(night, hull(0, -50), 1)
  assert.equal(night.state, 'night')
})

test('Dawn does not end the night at sea', () => {
  const night = new Night(wreck(), home, open)
  run(night, hull(0, -700, true), 30)
  const people = night.aboard.filter((t) => t.kind === 'person').length
  run(night, hull(0, -700), nightRules.length)
  assert.equal(night.state, 'night')
  assert.equal(night.aboard.filter((t) => t.kind === 'person').length, people)
})

test('A held boat stays in place against the current', () => {
  const sea = new Sea()
  const boat = new Vessel()
  const helm = { thrust: 1, turn: 1 }
  let t = 0
  const step = (seconds) => {
    for (let i = 0; i < seconds * 30; i++) {
      t += 1 / 30
      sea.update(t, 1 / 30)
      boat.step(1 / 30, sea, helm)
    }
  }
  step(5)
  boat.hold = true
  step(10)
  const x = boat.position.x,
    z = boat.position.z
  step(20)
  const moved = Math.hypot(boat.position.x - x, boat.position.z - z)
  assert.ok(moved < 1.5, `held boat moved ${moved.toFixed(2)} m`)
  assert.ok(Math.abs(boat.speed) < nightRules.still)
  // Releasing leaves the engine idle, not back at cruise.
  boat.hold = false
  helm.thrust = 0
  helm.turn = 0
  step(10)
  assert.ok(boat.speed < 4, `speed after release ${boat.speed.toFixed(2)}`)
})

test('Sailing around inside the home lee never ends the night', () => {
  const waters = homeWaters()
  const night = new Night(
    wreckTargets(),
    (x, z) => waters.calm(x, z) < 0.5 && Math.hypot(x + 230, z + 20) < 720,
    (x, z) => waters.calm(x, z) > 0.85,
  )
  for (let x = -57; x < 500; x += 5) night.update(0.1, hull(x, -9))
  assert.equal(night.state, 'night')
  night.update(0.1, hull(-57, -700))
  night.update(0.1, hull(-57, -9))
  // Empty-handed: still out.
  assert.equal(night.state, 'night')
})

test('Stopping at the first prompt on the way to the flare brings every person within reach', () => {
  // Approach from three directions, bow on the wreck (bow = (sin h, -cos h)).
  for (const [x0, z0] of [
    [-40, -380],
    [-260, -480],
    [200, -500],
  ]) {
    const sea = new Sea()
    const boat = new Vessel()
    boat.position.set(x0, 0, z0)
    boat.heading = Math.atan2(-40 - x0, -(-720 - z0))
    const night = new Night(wreckTargets(), () => false, () => false)
    let t = 0
    const helm = { thrust: 0, turn: 0 }
    while (t < 90 && !boat.hold) {
      t += 1 / 30
      sea.update(t, 1 / 30)
      boat.step(1 / 30, sea, helm)
      if (night.canStop(boat)) boat.hold = true
    }
    assert.ok(boat.hold, `prompt never appeared from x=${x0}`)
    for (let i = 0; i < 15 * 30; i++) {
      t += 1 / 30
      sea.update(t, 1 / 30)
      boat.step(1 / 30, sea, helm)
    }
    const far = Math.max(
      ...night.targets
        .filter((p) => p.kind === 'person')
        .map((p) => Math.hypot(p.x - boat.position.x, p.z - boat.position.z)),
    )
    assert.ok(far <= nightRules.reach, `from x=${x0}: farthest person ${far.toFixed(1)} m`)
  }
})

test('When a flare goes out, the people still in the water there are lost', () => {
  const sites = [{ x: 0, z: -700, flare: 60 }]
  const night = new Night(wreckTargets(0, -700, 0), home, open, sites)
  run(night, hull(0, -700, true), 8)
  const aboard = night.aboard.length
  assert.ok(aboard >= 1)
  run(night, hull(0, -400), 30)
  assert.equal(night.targets.filter((t) => t.fate === 'lost').length, 0, 'flare still burning')
  run(night, hull(0, -400), 30)
  const lost = night.targets.filter((t) => t.fate === 'lost')
  assert.equal(lost.length, 3 - aboard)
  assert.ok(lost.every((t) => t.kind === 'person'))
  assert.equal(night.flareLeft(0), 0)
})

test('The MVP night has more people than deck room, and the routes fit the night only tightly', () => {
  const { sites, targets } = nightWrecks()
  const people = targets.filter((t) => t.kind === 'person').length
  assert.ok(people > nightRules.deck)
  const cruise = 15
  const leg = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) / cruise
  const start = { x: -57, z: -9 }
  const home = { x: -150, z: -20 }
  const [near, far] = sites
  // The far wreck can be reached before its flare dies...
  assert.ok(leg(start, far) + 20 < far.flare)
  // ...and doing both, with a stop at each, fits the night with little to spare.
  const both = leg(start, far) + 25 + leg(far, near) + 20 + leg(near, home)
  assert.ok(both < nightRules.length, `both wrecks ${both.toFixed(0)} s`)
  assert.ok(both > nightRules.length * 0.7, `both wrecks ${both.toFixed(0)} s is too easy`)
})
