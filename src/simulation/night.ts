// One night at sea: the dawn clock, the people and cargo in the water, the
// deck that holds them and the return home. Pure logic, no rendering.

export type Cargo = 'person' | 'crate'
export type Fate = 'water' | 'boarding' | 'deck' | 'lost'

export interface Target {
  kind: Cargo
  x: number
  z: number
  fate: Fate
  // Index of the wreck site this target belongs to.
  site: number
}

// A wreck marked by a hand flare. The flare burns for `flare` seconds; when
// it goes out, the people still in the water there are lost.
export interface Site {
  x: number
  z: number
  flare: number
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
  length: 360,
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
  // Debug: how fast the night clock runs (0 freezes it).
  rate = 1
  private departed = false
  readonly targets: Target[]
  readonly sites: Site[]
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
    sites: Site[] = [],
    rules: NightRules = nightRules,
  ) {
    this.targets = targets
    this.sites = sites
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
  // Seconds of flare left at a site; Infinity for a site without one.
  flareLeft(site: number) {
    const s = this.sites[site]
    return s ? Math.max(0, s.flare - this.clock) : Infinity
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
    // At dawn the clock rests; the sea stays open until the boat comes home.
    this.clock = Math.min(this.rules.length, this.clock + dt * this.rate)
    const { x, z } = hull.position
    if (!this.departed && this.open(x, z)) this.departed = true
    // A flare that has gone out takes those still in the water with it.
    for (const t of this.targets) {
      if (t.kind === 'person' && t.fate === 'water' && this.flareLeft(t.site) <= 0) t.fate = 'lost'
    }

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

    // Only a return with someone or something aboard ends the night; sailing
    // home empty-handed just carries on.
    if (this.departed && this.aboard.length > 0 && !this.boarding && this.home(x, z)) this.finish('home')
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
export function wreckTargets(x = -40, z = -720, site = 0): Target[] {
  const at = (kind: Cargo, dx: number, dz: number): Target => ({
    kind,
    x: x + dx,
    z: z + dz,
    fate: 'water',
    site,
  })
  return [
    at('person', -9, 4),
    at('person', 6, -8),
    at('person', 14, 9),
    at('crate', -4, -13),
    at('crate', 11, -1),
    at('crate', -15, -4),
  ]
}

// MVP night. Distances are measured in time at cruise (about 15 m/s):
// start to near wreck ~45 s, start to far wreck ~2 min, far to near ~1.5 min,
// far wreck home ~2 min 15 s. The night is six minutes. The near wreck is
// safe and patient; the far one has more people and a short flare. Five
// people and four places on deck: someone is always a choice.
export function nightWrecks() {
  const sites: Site[] = [
    { x: -70, z: -650, flare: 330 },
    { x: 500, z: -1900, flare: 210 },
  ]
  const near = wreckTargets(sites[0].x, sites[0].z, 0).filter((_, i) => i !== 2 && i !== 5)
  const far = wreckTargets(sites[1].x, sites[1].z, 1)
  return { sites, targets: [...near, ...far] }
}
