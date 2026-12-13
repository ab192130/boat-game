// One night at sea: the dawn clock, the people and cargo in the water, the
// deck that holds them and the return home. Pure logic, no rendering.

export type Cargo = 'person' | 'crate'
export type Fate = 'water' | 'boarding' | 'deck' | 'lost'

export interface Target {
  kind: Cargo
  x: number
  z: number
  fate: Fate
}

export interface Hull {
  position: { x: number; z: number }
  speed: number
  hold: boolean
}

export type NightState = 'night' | 'home' | 'dawn'

export interface NightRules {
  // Seconds from dusk to dawn.
  length: number
  // People and crates share the deck.
  deck: number
  // Seconds for one person or one crate to come aboard.
  board: Record<Cargo, number>
  // Everything within this distance of the hull can be taken while stopped.
  reach: number
  // The stop prompt appears this close to the nearest target, well inside
  // reach, so stopping at the prompt always brings everyone within reach.
  prompt: number
  // The boat must have slowed below this speed (m/s) before anyone boards.
  still: number
}

export const nightRules: NightRules = {
  length: 480,
  deck: 4,
  board: { person: 3.5, crate: 2.5 },
  reach: 52,
  prompt: 24,
  still: 1.2,
}

export interface Result {
  state: NightState
  people: number
  crates: number
  lost: number
  minutes: number
}

export class Night {
  clock = 0
  state: NightState = 'night'
  progress = 0
  boarding: Target | null = null
  private departed = false
  readonly targets: Target[]
  readonly rules: NightRules
  // True inside the sheltered lee of the home island.
  private readonly home: (x: number, z: number) => boolean
  // True on open water. Reaching home only ends the night after the boat
  // has been out, so sailing around inside the home lee never ends it.
  private readonly open: (x: number, z: number) => boolean

  constructor(
    targets: Target[],
    home: (x: number, z: number) => boolean,
    open: (x: number, z: number) => boolean,
    rules: NightRules = nightRules,
  ) {
    this.targets = targets
    this.home = home
    this.open = open
    this.rules = rules
  }

  get over() {
    return this.state !== 'night'
  }
  // 0 at dusk, 1 at dawn.
  get time() {
    return Math.min(1, this.clock / this.rules.length)
  }
  get aboard() {
    return this.targets.filter((t) => t.fate === 'deck')
  }
  get free() {
    return this.rules.deck - this.aboard.length - (this.boarding ? 1 : 0)
  }

  // Targets close enough to take aboard if the boat stops here.
  inReach(hull: Hull, range = this.rules.reach) {
    return this.targets.filter(
      (t) => t.fate === 'water' && Math.hypot(t.x - hull.position.x, t.z - hull.position.z) <= range,
    )
  }
  // Show the stop prompt: something is close and there is room on deck.
  canStop(hull: Hull) {
    return this.free > 0 && this.inReach(hull, this.rules.prompt).length > 0
  }

  update(dt: number, hull: Hull) {
    if (this.over || dt <= 0) return
    this.clock += dt
    const { x, z } = hull.position
    if (!this.departed && this.open(x, z)) this.departed = true

    // Boarding only happens while stopped. Letting go leaves whoever is on the
    // rail in the water, where they can still be taken later.
    if (this.boarding && !hull.hold) {
      this.boarding.fate = 'water'
      this.boarding = null
      this.progress = 0
    }
    if (hull.hold && Math.abs(hull.speed) < this.rules.still) {
      if (!this.boarding && this.free > 0) {
        // People before cargo, nearest first.
        const rank = (t: Target) => (t.kind === 'person' ? 0 : 1e6) + Math.hypot(t.x - x, t.z - z)
        const nearest = this.inReach(hull).sort((a, b) => rank(a) - rank(b))[0]
        if (nearest) {
          nearest.fate = 'boarding'
          this.boarding = nearest
          this.progress = 0
        }
      }
      if (this.boarding) {
        this.progress += dt / this.rules.board[this.boarding.kind]
        if (this.progress >= 1) {
          this.boarding.fate = 'deck'
          this.boarding = null
          this.progress = 0
        }
      }
    }

    if (this.departed && this.home(x, z)) this.finish('home')
    else if (this.clock >= this.rules.length) this.finish('dawn')
  }

  private finish(state: NightState) {
    this.state = state
    if (this.boarding) this.boarding.fate = 'water'
    this.boarding = null
    // Whoever is still in the water when the night ends is not found again.
    for (const t of this.targets) if (t.fate === 'water' && t.kind === 'person') t.fate = 'lost'
    // Dawn throws the boat ashore; one of those on deck goes over the side.
    if (state === 'dawn') {
      const person = this.aboard.find((t) => t.kind === 'person')
      if (person) person.fate = 'lost'
    }
  }

  result(): Result {
    const kept = this.aboard
    return {
      state: this.state,
      people: kept.filter((t) => t.kind === 'person').length,
      crates: kept.filter((t) => t.kind === 'crate').length,
      lost: this.targets.filter((t) => t.kind === 'person' && t.fate === 'lost').length,
      minutes: this.clock / 60,
    }
  }
}

// MVP wreck: open water between the home island and the shelter island,
// roughly straight ahead of the boat at the start. Everything floats within
// one stop of each other so the decision is when to leave, not how to steer.
export function wreckTargets(x = -40, z = -720): Target[] {
  const at = (kind: Cargo, dx: number, dz: number): Target => ({ kind, x: x + dx, z: z + dz, fate: 'water' })
  return [
    at('person', -9, 4),
    at('person', 6, -8),
    at('person', 14, 9),
    at('crate', -4, -13),
    at('crate', 11, -1),
    at('crate', -15, -4),
  ]
}
