import { BufferAttribute, BufferGeometry } from 'three'

// Procedural toy foliage: broad curved leaf blades, bushes made of them and
// small round-petalled flowers, all flat vertex-coloured triangles. The
// shapes and colours follow the vegetation in the Tidebound prototype.

type V = [number, number, number]
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: V, f: number): V => [a[0] * f, a[1] * f, a[2] * f]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V): V => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))
const polar = (a: number, r: number, h = 0): V => [Math.sin(a) * r, h, Math.cos(a) * r]

// sRGB hex to the linear values the scene's shaders work in.
const lin = (hex: number): V => [(hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255].map((c) => c ** 2.2) as V

const LEAVES = [0x30733a, 0x298245, 0x51a52d, 0x79b434, 0x367932].map(lin)
const PETALS = [0xff552c, 0xff8b1b, 0xff3960, 0xffdf52].map(lin)
const HEART = lin(0xffcb32)
const STEM = lin(0x579328)
const CROWNS = [0x29643e, 0x438934, 0x297849, 0x5c9233, 0x226343, 0x4d902b].map(lin)
const BARK = lin(0x604336)
const BRANCH = lin(0x4e372b)
const PALM_BARK = [lin(0x936040), lin(0x805238)]
const FRONDS_IN = [0x347234, 0x367b43, 0x448333].map(lin)
const FRONDS_OUT = [0x6eaa29, 0x83bf38, 0x479633, 0x449643, 0x79ad21].map(lin)
const COCONUT = lin(0x957023)
const STONES = [0x897669, 0x75666a, 0x675f61, 0x786c65, 0x635664].map(lin)
const MOSS = lin(0x658142)
const MOSS_TOP = lin(0x829c39)
// Sea-stack moss: a little deeper and less acid than the beach boulders'.
const STACK_MOSS = lin(0x5a7438)
const STACK_MOSS_TOP = lin(0x6c8a3a)
// Wet, darkened rock at the foot, where the swell washes.
const WET_ROCK = lin(0x3e3538)
// Mostly dark red-brown pebbles, the odd pale shell.
const SHELLS = [0x8a5a48, 0x6e4a40, 0xa06a52, 0x7c5a50, 0x8a5a48, 0xe7d2b0].map(lin)
const DRIFTWOOD = [lin(0xa8957a), lin(0x8f7c66), lin(0xb5a68f)]

export class Foliage {
  private pos: number[] = []
  private nor: number[] = []
  private col: number[] = []
  private sw: number[] = []
  // Wind weight of the triangles being written: how far, in local units,
  // the vertex may swing in the wind (0 = rigid trunk or stem).
  private sway = 0
  private rand: () => number

  constructor(rand: () => number) {
    this.rand = rand
  }

  private R(a: number, b: number) {
    return a + (b - a) * this.rand()
  }

  private pick<T>(list: T[]) {
    return list[Math.floor(this.rand() * list.length)]
  }

  private tri(a: V, b: V, c: V, color: V, n?: V) {
    const normal = n ?? unit(cross(sub(b, a), sub(c, a)))
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2])
      this.nor.push(normal[0], normal[1], normal[2])
      this.col.push(color[0], color[1], color[2])
      this.sw.push(this.sway)
    }
  }

  // One leaf: rises from p along bearing ang, arcs over and droops; widest
  // in the middle, darker at the root and lighter towards the tip.
  // split: the edges are cut at random into separate leaflets, as on a
  // palm frond.
  blade(p: V, ang: number, len: number, rise: number, drop: number, width: number, color: V, segments = 4, split = false) {
    const side = polar(ang + Math.PI / 2, 1)
    const tilt = this.R(-0.5, 0.5)
    let l = p,
      r = p,
      m = p
    for (let i = 1; i <= segments; i++) {
      const t = i / segments
      const w = width * Math.max(0, Math.sin(Math.PI * t)) ** 0.68
      const v = add(p, polar(ang + tilt * t * 0.24, len * t, rise * t - drop * t * t))
      const q = add(add(v, mul(side, -w)), [0, -w * 0.4, 0])
      const e = add(add(v, mul(side, w)), [0, -w * 0.42, 0])
      const shade = mul(color, 0.72 + 0.38 * t)
      this.sway = len * 0.047 * t
      let n = unit(cross(unit(sub(v, m)), side))
      if (n[1] < 0) n = mul(n, -1)
      for (const s of [-1, 1]) {
        const edge = s === 1 ? r : l,
          end = s === 1 ? e : q
        const normal = unit(add(n, mul(side, s * 0.41)))
        const a = split ? add(edge, mul(sub(end, edge), this.R(0.03, 0.24))) : edge
        const c = mul(shade, (s === 1 ? 0.93 : 1.07) * (split ? this.R(0.82, 1.14) : 1))
        this.tri(m, a, v, c, normal)
        if (i !== segments) this.tri(a, end, v, c, normal)
      }
      l = q
      r = e
      m = v
    }
    this.sway = 0
  }

  bush(p: V, s: number) {
    for (let i = 0; i < 9; i++) {
      const r = s * this.R(0.57, 1.22)
      this.blade(p, i * 2.4, r, r * this.R(1.3, 2.35), r * this.R(0.8, 1.56), r * 0.22, this.pick(LEAVES))
    }
  }

  private oval(p: V, w: number, h: number, d: number, color: V, num = 4, rows = 2, rough = 0) {
    let last: V[] | undefined
    for (let i = 0; i <= rows; i++) {
      const v = Math.PI * (i / rows - 0.5)
      const ring: V[] = []
      for (let j = 0; j < num; j++) {
        const a = (Math.PI * 2 * j) / num + (i % 2) * 0.21
        const r = Math.cos(v) * (1 + (rough ? this.R(-rough, rough) : 0))
        ring.push(add(p, [Math.sin(a) * w * r, h * Math.sin(v), Math.cos(a) * d * r]))
      }
      if (last)
        for (let j = 0; j < num; j++) {
          const t = (j + 1) % num
          if (i > 1) this.tri(last[j], last[t], ring[t], color)
          if (i < rows) this.tri(last[j], ring[t], ring[j], color)
        }
      last = ring
    }
  }

  // A small flower: a thin stem and a ring of round petals with a warm heart.
  flower(p: V, s: number) {
    const q = add(p, polar(this.R(0, Math.PI * 2), 0.23 * s, 0.84 * s))
    const side = unit(cross(unit(sub(q, p)), [1, 0, 0]))
    const w = 0.03 * s
    this.tri(add(p, mul(side, -w)), add(p, mul(side, w)), q, STEM)
    const color = this.pick(PETALS)
    this.sway = s * 0.08
    for (let i = 0; i < 6; i++) {
      const t = i / 6
      this.oval(add(q, polar(i * 2.4, s * (1 - t) * 0.113, t * s * 0.32)), 0.074 * s, 0.113 * s, 0.077 * s, i === 5 ? HEART : color)
    }
    this.sway = 0
  }

  // A tapered prism from a (radius r) to b (radius s).
  tube(a: V, b: V, r: number, s: number, color: V, num = 6) {
    const z = unit(sub(b, a))
    const x = unit(cross(z, Math.abs(z[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]))
    const y = cross(z, x)
    let v = x
    for (let i = 1; i <= num; i++) {
      const ang = (Math.PI * 2 * i) / num
      const u = add(mul(x, Math.cos(ang)), mul(y, Math.sin(ang)))
      const m = add(a, mul(v, r)),
        l = add(a, mul(u, r)),
        p = add(b, mul(u, s)),
        q = add(b, mul(v, s))
      const n = unit(add(v, u))
      this.tri(m, l, p, color, n)
      this.tri(m, p, q, color, n)
      if (s) this.tri(q, p, b, color, z)
      v = u
    }
  }

  // A round-crowned tree: a leaning trunk and four lumpy leaf balls.
  tree(p: V, h: number, s: number) {
    const top = add(p, polar(this.R(0, Math.PI * 2), this.R(0.2, 1.6) * (h / 7), h))
    this.tube(add(p, [0, -0.64, 0]), top, h * 0.067, h * 0.02, BARK)
    for (let j = 0; j < 4; j++) {
      const q = add(top, polar(j * 2.4, j === 0 ? 0 : s * 0.63, j === 0 ? s * 0.32 : this.R(-0.9, 0.12) * (s / 2)))
      if (j) this.tube(add(p, mul(sub(top, p), 0.54)), q, h * 0.02, h * 0.007, BRANCH, 5)
      this.sway = s * 0.05
      this.oval(q, s, s * 0.82, s, this.pick(CROWNS), 7, 4, 0.24)
      this.sway = 0
    }
  }

  // A palm: a curving ringed trunk of height h leaning `lean` metres towards
  // bearing ang, a crown of broad drooping fronds and a few coconuts.
  palm(p: V, h: number, ang: number, lean: number) {
    let q = add(p, [0, -0.31, 0])
    const n = 10
    for (let i = 1; i <= n; i++) {
      const t = i / n
      const r = h * (0.033 - 0.017 * t + 0.013 * (1 - t) ** 2)
      const v = add(p, polar(ang, lean * (t * 0.42 + t * t * 0.58), h * t))
      this.tube(q, v, r * 1.15, r, mul(PALM_BARK[i % 2], 0.73 + 0.31 * t), 6)
      q = v
    }
    for (let i = 0; i < 15; i++) {
      const t = i / 15,
        a = i * 2.4 + ang,
        s = h * this.R(0.42, 0.65)
      this.blade(q, a, s * (1 - t * 0.47), s * (0.52 + t * 0.98), s * (1.21 - t * 0.52), s * 0.136, this.pick(t < 0.3 ? FRONDS_IN : FRONDS_OUT), 12, true)
    }
    for (let i = 0; i < 4; i++) this.oval(add(q, polar(i * 2, h * 0.03, -h * 0.025)), h * 0.025, h * 0.032, h * 0.026, COCONUT, 5, 3)
  }

  // A chunky boulder of four stacked, jittered rings closing to a point,
  // half-width w, height h, half-depth d; optionally with a mossy cap.
  // stack: sea-stack colouring, deeper moss and a dark wet foot.
  rock(w: number, h: number, d: number, moss: boolean, stack = false) {
    const c = this.pick(STONES)
    const num = 8
    const a0 = this.R(0, Math.PI * 2),
      tx = this.R(-0.32, 0.32),
      tz = this.R(-0.29, 0.29)
    const rings: V[][] = []
    for (let i = 0; i < 4; i++) {
      const ring: V[] = []
      for (let j = 0; j < num; j++) {
        const a = a0 + (j * Math.PI * 2) / num
        const r = [0.97, 1, 0.81, 0.57][i] * this.R(0.85, 1.1)
        const t = [-0.45, 0.28, 0.82, 1][i] + this.R(-0.07, 0.07)
        ring.push([w * (Math.sin(a) * r + t * tx), t * h, d * (Math.cos(a) * r + t * tz)])
      }
      rings.push(ring)
    }
    const apex: V = [tx * w, h * 1.07, tz * d]
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < num; j++) {
        const k = (j + 1) % num
        const [a, b, q, e] = [rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]]
        const mossSide = stack ? STACK_MOSS : MOSS
        const foot = stack ? WET_ROCK : mul(c, 0.72)
        const color = mul(i === 0 ? foot : moss && i === 2 ? mossSide : c, this.R(0.85, 1.12))
        this.tri(a, b, q, color)
        this.tri(a, q, e, mul(color, 1.04))
        if (i === 2) this.tri(e, q, apex, moss ? (stack ? STACK_MOSS_TOP : MOSS_TOP) : mul(c, 1.15))
      }
  }

  // A few flat pebbles (and the odd shell) over a patch about 2.5 m across.
  shells(count: number) {
    for (let i = 0; i < count; i++) {
      const r = this.R(0.1, 0.3)
      this.oval([this.R(-1.25, 1.25), 0, this.R(-1.25, 1.25)], r, r * 0.35, r * 0.81, this.pick(SHELLS), 4, 2)
    }
  }

  // Sun-bleached driftwood lying on the sand along +Z, length 1, with a
  // stub of a branch.
  driftwood() {
    const c = this.pick(DRIFTWOOD)
    const bend = this.R(-0.06, 0.06)
    const mid: V = [bend, 0.03, 0.5]
    this.tube([0, 0.04, 0], mid, 0.06, 0.055, c, 6)
    this.tube(mid, [-bend, 0.03, 1], 0.055, 0.035, mul(c, 0.95), 6)
    const side = this.rand() < 0.5 ? -1 : 1
    this.tube(add(mid, [0, 0, -0.1]), add(mid, [side * 0.22, 0.05, 0.12]), 0.03, 0.012, mul(c, 0.9), 5)
  }

  geometry() {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    g.setAttribute('sway', new BufferAttribute(new Float32Array(this.sw), 1))
    return g
  }
}
