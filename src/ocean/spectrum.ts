// Three non-commensurate, directional, deep water wave bands. The CPU and renderer
// share the same Lagrangian displacement grids, including horizontal chop.
import { clamp, randomStream, smooth, TAU } from '../simulation/math.ts'
import { RogueWave } from './rogue.ts'

export const N = 128
const MASK = N - 1
const CELLS = N * N
const rev = new Int32Array(N)
const twiddle = new Float32Array(N * 2)
for (let i = 0; i < N; i++) {
  for (let k = 1; k < N; k <<= 1) rev[i] = rev[i] * 2 + Number(Boolean(i & k))
  twiddle[i * 2] = Math.cos((TAU * i) / N)
  twiddle[i * 2 + 1] = Math.sin((TAU * i) / N)
}

// Two complex transforms in parallel. The input is already bit reversed on
// both axes. Omit inverse normalization because the spectrum is in metres.
function inverseFFT(a: Float32Array, stride: number, step: number) {
  for (let half = 1; half < N; half *= 2) {
    const width = half * stride
    for (let j = 0; j < half; j++) {
      const cos = twiddle[(j * N) / half]
      const sin = twiddle[(j * N) / half + 1]
      for (let block = j * stride; block < N * stride; block += width * 2) {
        for (let i = block; i < block + step * N; i += step) {
          const k = i + width
          const r = a[k] * cos - a[k + 1] * sin
          const q = a[k] * sin + a[k + 1] * cos
          const u = a[k + 2] * cos - a[k + 3] * sin
          const v = a[k + 2] * sin + a[k + 3] * cos
          a[k] = a[i] - r
          a[k + 1] = a[i + 1] - q
          a[k + 2] = a[i + 2] - u
          a[k + 3] = a[i + 3] - v
          a[i] += r
          a[i + 1] += q
          a[i + 2] += u
          a[i + 3] += v
        }
      }
    }
  }
}

type Band = {
  span: number
  minLength: number
  maxLength: number
  rms: number
  chop: number
  breaking: number
  life: number
  peak: number
  seed: number
}

// The variance is integrated explicitly, then normalized to the desired
// significant wave height. The 1/k Jacobian converts polar density to a grid.
function modesFor(band: Band) {
  const rand = randomStream(band.seed)
  const waves: number[] = []
  const { span, minLength, maxLength, rms, chop, peak } = band
  const dk = TAU / span
  const wp = Math.sqrt((9.81 * TAU) / peak)
  const directional = (x: number, z: number) => {
    const along = Math.max(0, z * 0.935 - x * 0.355)
    const cross = Math.max(0, z * 0.46 + x * 0.888)
    return along ** (span > 100 ? 6 : 3.7) + 0.23 * cross ** 5 + 0.012
  }
  let variance = 0
  for (let j = 0; j < N / 2; j++) {
    for (let i = j ? -N / 2 + 1 : 1; i < N / 2; i++) {
      const k = Math.hypot(i, j) * dk
      const wavelength = TAU / k
      if (wavelength < minLength || wavelength > maxLength) continue
      const omega = Math.sqrt(9.81 * k)
      const sigma = omega <= wp ? 0.07 : 0.09
      const r = Math.exp(-0.5 * ((omega - wp) / (sigma * wp)) ** 2)
      const spectrum = omega ** -5 * Math.exp(-1.25 * (wp / omega) ** 4) * 3.2 ** r
      const weight =
        ((spectrum * 0.5 * omega) / (k * k)) *
        smooth(minLength, minLength * 1.38, wavelength) *
        (1 - smooth(maxLength * 0.76, maxLength, wavelength))
      const x = (i * dk) / k
      const z = (j * dk) / k
      const ap = Math.sqrt(-Math.log(1 - rand()) * weight * directional(x, z))
      const an = Math.sqrt(-Math.log(1 - rand()) * weight * directional(-x, -z))
      const p = rand() * TAU
      const n = rand() * TAU
      variance += 2 * (ap * ap + an * an)
      waves.push(
        (rev[i & MASK] + rev[j] * N) * 4,
        (rev[-i & MASK] + rev[-j & MASK] * N) * 4,
        omega,
        x * chop,
        z * chop,
        k * chop,
        ap * Math.cos(p),
        ap * Math.sin(p),
        an * Math.cos(n),
        an * Math.sin(n),
      )
    }
  }
  const scale = rms / Math.sqrt(variance)
  for (let w = 0; w < waves.length; w += 10) {
    for (let c = 6; c < 10; c++) waves[w + c] *= scale
  }
  return Float32Array.from(waves)
}

export class WaveBand {
  readonly band: Band
  readonly data = new Float32Array(CELLS * 4)
  readonly white = new Float32Array(CELLS)
  private readonly modes: Float32Array
  private readonly weights = new Float64Array(8)
  constructor(band: Band) {
    this.band = band
    this.modes = modesFor(band)
  }

  update(time: number, dt: number, scale: number) {
    const m = this.modes
    const a = this.data
    a.fill(0)
    for (let q = 0; q < m.length; q += 10) {
      const p = m[q]
      const n = m[q + 1]
      const angle = time * m[q + 2]
      const c = Math.cos(angle) * scale
      const s = Math.sin(angle) * scale
      // H(k,t) = h0(k)e^-iwt + conj(h0(-k))e^iwt.
      const hr = (m[q + 6] + m[q + 8]) * c + (m[q + 7] + m[q + 9]) * s
      const hi = (m[q + 7] - m[q + 9]) * c + (m[q + 8] - m[q + 6]) * s
      const x = m[q + 3]
      const z = m[q + 4]
      const compress = m[q + 5]
      // Pack H + i Dx and Dz + i C, where C = -div(D). Each is Hermitian
      // before packing, so the four spatial fields are all real-valued.
      a[p] = hr * (1 - x)
      a[p + 1] = hi * (1 - x)
      a[n] = hr * (1 + x)
      a[n + 1] = -hi * (1 + x)
      a[p + 2] = -hi * (z + compress)
      a[p + 3] = hr * (z + compress)
      a[n + 2] = -hi * (z - compress)
      a[n + 3] = -hr * (z - compress)
    }
    inverseFFT(a, 4, N * 4)
    inverseFFT(a, N * 4, 4)
    const decay = Math.exp(-dt / this.band.life)
    const threshold = this.band.breaking
    for (let i = 0; i < CELLS; i++) {
      const k = i * 4 + 3
      const live = clamp((a[k] - threshold) * 3.6, 0, 1)
      this.white[i] = Math.max(this.white[i] * decay, live)
      a[k] = this.white[i]
    }
  }

  // Invert the horizontal displacement to sample a fixed world point, even
  // on a steep wave face. Each step re-evaluates bilinear interpolation.
  height(x: number, z: number, iterations = 2) {
    const scale = N / this.band.span
    const a = this.data
    const x0 = x * scale,
      z0 = z * scale
    let u = x0,
      v = z0
    for (let i = 0; ; i++) {
      const ix = Math.floor(u),
        iz = Math.floor(v)
      const fx = u - ix,
        fz = v - iz
      const x1 = (ix & MASK) * 4,
        x2 = ((ix + 1) & MASK) * 4
      const z1 = (iz & MASK) * N * 4,
        z2 = ((iz + 1) & MASK) * N * 4
      const p = z1 + x1,
        q = z1 + x2,
        r = z2 + x1,
        s = z2 + x2
      const w = (1 - fx) * (1 - fz),
        b = fx * (1 - fz)
      const c = (1 - fx) * fz,
        d = fx * fz
      if (i === iterations) return a[p] * w + a[q] * b + a[r] * c + a[s] * d
      u = x0 - scale * (a[p + 1] * w + a[q + 1] * b + a[r + 1] * c + a[s + 1] * d)
      v = z0 - scale * (a[p + 2] * w + a[q + 2] * b + a[r + 2] * c + a[s + 2] * d)
    }
  }

  // Same cubic basis as swell() in the surface vertex shader. Evaluate the
  // horizontal channels first to recover the point's material coordinates.
  smoothHeight(x: number, z: number, iterations = 3) {
    const scale = N / this.band.span
    const x0 = x * scale,
      z0 = z * scale
    const a = this.data,
      weights = this.weights
    let u = x0,
      v = z0
    for (let i = 0; ; i++) {
      const ix = Math.floor(u),
        iz = Math.floor(v)
      cubicBasis(u - ix, weights, 0)
      cubicBasis(v - iz, weights, 4)
      let dx = 0,
        dz = 0,
        h = 0
      for (let j = 0; j < 4; j++) {
        const row = ((iz + j - 1) & MASK) * N
        const wz = weights[4 + j]
        for (let k = 0; k < 4; k++) {
          const p = (row + ((ix + k - 1) & MASK)) * 4
          const w = wz * weights[k]
          if (i === iterations) h += w * a[p]
          else {
            dx += w * a[p + 1]
            dz += w * a[p + 2]
          }
        }
      }
      if (i === iterations) return h
      u = x0 - scale * dx
      v = z0 - scale * dz
    }
  }
}

function cubicBasis(t: number, out: Float64Array, offset: number) {
  const s = 1 - t
  out[offset] = (s * s * s) / 6
  out[offset + 1] = (4 - 6 * t * t + 3 * t * t * t) / 6
  out[offset + 2] = (4 - 6 * s * s + 3 * s * s * s) / 6
  out[offset + 3] = (t * t * t) / 6
}

export class Sea {
  readonly rogue = new RogueWave()
  readonly swell = new WaveBand({
    span: 318,
    minLength: 7.7,
    maxLength: 198,
    // Taller long swells need less horizontal pull per metre of height.
    // Keep the material grid invertible for both the hull and the camera.
    rms: 1.98,
    chop: 0.84,
    breaking: 0.324,
    life: 1.75,
    peak: 79,
    seed: 4185,
  })
  readonly chop = new WaveBand({
    span: 43.7,
    minLength: 1.07,
    maxLength: 10.8,
    rms: 0.132,
    chop: 1.23,
    breaking: 0.35,
    life: 0.81,
    peak: 53,
    seed: 5667,
  })
  readonly ripple = new WaveBand({
    span: 5.97,
    minLength: 0.148,
    maxLength: 1.6,
    rms: 0.015,
    chop: 1.08,
    breaking: 0.36,
    life: 0.26,
    peak: 19,
    seed: 77,
  })
  readonly bands = [this.swell, this.chop, this.ripple]
  surge = 0
  // 0 = storm night, 1 = fair-weather day: a calm sea with small long waves.
  fair = 0

  update(t: number, dt: number) {
    // Long groups interfere on a slower period than individual breakers.
    this.surge = smooth(
      -0.83,
      0.95,
      Math.cos(t * 0.177 + 0.7) * 0.84 + Math.cos(t * 0.318 - 0.24) * 0.34,
    )
    const calm = 1 - this.fair
    this.swell.update(t, dt, (0.68 + this.surge * 0.73) * (0.22 + 0.78 * calm))
    this.chop.update(t, dt, (0.95 + this.surge * 0.18) * (0.3 + 0.7 * calm))
    this.ripple.update(t, dt, (0.94 + this.surge * 0.12) * (0.55 + 0.45 * calm))
  }

  // Share of the open-sea waves present at a point: 1 on open water, lower in
  // the lee of an island. Must match `shelter()` in surface.vert.glsl.
  shelter: (x: number, z: number) => number = () => 1

  height(x: number, z: number) {
    const calm = this.shelter(x, z)
    return (
      calm * (this.swell.smoothHeight(x, z) + (1 - this.fair) * this.rogue.height(x, z)) +
      (0.3 + 0.7 * calm) * this.chop.height(x, z, 1)
    )
  }

  // The long rogue profile alone, as the hull's carrier wave.
  rogueHeight(x: number, z: number) {
    return (1 - this.fair) * this.shelter(x, z) * this.rogue.height(x, z)
  }
}
