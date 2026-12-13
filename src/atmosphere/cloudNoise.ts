import { Data3DTexture, DataTexture, LinearFilter, RedFormat, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three'
import { randomStream } from '../simulation/math.ts'

// Tileable 3D noise for volumetric clouds, after Schneider's "Real-time
// volumetric cloudscapes" (Guerrilla, Horizon Zero Dawn):
//   shape:  R = Perlin-Worley, GBA = Worley at rising frequencies
//   detail: R = Worley FBM for eroding the edges
// Generated once at startup, so no asset download is needed.

function worley(size: number, cells: number, seed: number) {
  const rand = randomStream(seed)
  const points = new Float32Array(cells * cells * cells * 3)
  for (let i = 0; i < points.length; i++) points[i] = rand()
  const out = new Float32Array(size * size * size)
  const scale = cells / size
  let k = 0
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const px = (x + 0.5) * scale,
          py = (y + 0.5) * scale,
          pz = (z + 0.5) * scale
        const cx = Math.floor(px),
          cy = Math.floor(py),
          cz = Math.floor(pz)
        let best = 9
        for (let dz = -1; dz <= 1; dz++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const gx = cx + dx,
                gy = cy + dy,
                gz = cz + dz
              // Wrap the cell index so the texture tiles.
              const wx = ((gx % cells) + cells) % cells,
                wy = ((gy % cells) + cells) % cells,
                wz = ((gz % cells) + cells) % cells
              const o = ((wz * cells + wy) * cells + wx) * 3
              const ex = gx + points[o] - px,
                ey = gy + points[o + 1] - py,
                ez = gz + points[o + 2] - pz
              const d = ex * ex + ey * ey + ez * ez
              if (d < best) best = d
            }
        out[k++] = 1 - Math.min(1, Math.sqrt(best))
      }
  return out
}

function perlin(size: number, period: number, seed: number) {
  const rand = randomStream(seed)
  const n = period * period * period
  const grads = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2,
      z = rand() * 2 - 1,
      r = Math.sqrt(1 - z * z)
    grads[i * 3] = r * Math.cos(a)
    grads[i * 3 + 1] = r * Math.sin(a)
    grads[i * 3 + 2] = z
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  const out = new Float32Array(size * size * size)
  const scale = period / size
  let k = 0
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const px = x * scale,
          py = y * scale,
          pz = z * scale
        const x0 = Math.floor(px),
          y0 = Math.floor(py),
          z0 = Math.floor(pz)
        const fx = px - x0,
          fy = py - y0,
          fz = pz - z0
        let sum = 0
        for (let c = 0; c < 8; c++) {
          const ox = c & 1,
            oy = (c >> 1) & 1,
            oz = (c >> 2) & 1
          const gi =
            ((((z0 + oz) % period) * period + ((y0 + oy) % period)) * period + ((x0 + ox) % period)) * 3
          const dot = grads[gi] * (fx - ox) + grads[gi + 1] * (fy - oy) + grads[gi + 2] * (fz - oz)
          const w = (ox ? fade(fx) : 1 - fade(fx)) * (oy ? fade(fy) : 1 - fade(fy)) * (oz ? fade(fz) : 1 - fade(fz))
          sum += dot * w
        }
        out[k++] = sum
      }
  return out
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const remap = (v: number, l0: number, h0: number, l1: number, h1: number) =>
  l1 + ((v - l0) / (h0 - l0)) * (h1 - l1)

function texture(data: Uint8Array, size: number, channels: 1 | 4) {
  const tex = new Data3DTexture(data, size, size, size)
  tex.format = channels === 4 ? RGBAFormat : RedFormat
  tex.type = UnsignedByteType
  tex.minFilter = tex.magFilter = LinearFilter
  tex.wrapS = tex.wrapT = tex.wrapR = RepeatWrapping
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  return tex
}

export function cloudNoise() {
  const S = 64
  // Perlin FBM, then dilated by Worley: billowy, connected cloud shapes.
  const p1 = perlin(S, 4, 11),
    p2 = perlin(S, 8, 12),
    p3 = perlin(S, 16, 13)
  const w1 = worley(S, 4, 21),
    w2 = worley(S, 8, 22),
    w3 = worley(S, 16, 23),
    w4 = worley(S, 32, 24)
  const shape = new Uint8Array(S * S * S * 4)
  for (let i = 0; i < S * S * S; i++) {
    const pf = clamp01((p1[i] + p2[i] * 0.5 + p3[i] * 0.25) * 0.9 + 0.5)
    const wf = w1[i] * 0.625 + w2[i] * 0.25 + w3[i] * 0.125
    const pw = clamp01(remap(pf, wf - 1, 1, 0, 1))
    shape[i * 4] = pw * 255
    shape[i * 4 + 1] = (w2[i] * 0.625 + w3[i] * 0.25 + w4[i] * 0.125) * 255
    shape[i * 4 + 2] = (w3[i] * 0.75 + w4[i] * 0.25) * 255
    shape[i * 4 + 3] = w4[i] * 255
  }
  const D = 32
  const d1 = worley(D, 4, 31),
    d2 = worley(D, 8, 32),
    d3 = worley(D, 16, 33)
  const detail = new Uint8Array(D * D * D)
  for (let i = 0; i < D * D * D; i++) detail[i] = (d1[i] * 0.625 + d2[i] * 0.25 + d3[i] * 0.125) * 255
  return { shape: texture(shape, S, 4), detail: texture(detail, D, 1), weather: weatherMap() }
}

// 2D weather map: where clouds may stand. Low-frequency Perlin-Worley,
// histogram-equalised so a threshold t leaves exactly a fraction t of the
// sky clear (t = 0.5 by day, about 0.18 in the storm).
export function weatherValues(size = 64) {
  const p = perlin(size, 4, 51),
    p2 = perlin(size, 8, 52),
    w = worley(size, 4, 53),
    w2 = worley(size, 8, 54)
  // Use one z-slice of the tileable 3D fields.
  const n = size * size
  const raw = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const pf = clamp01((p[i] + p2[i] * 0.5) * 0.9 + 0.5)
    raw[i] = clamp01(remap(pf, w[i] * 0.7 + w2[i] * 0.3 - 1, 1, 0, 1))
  }
  const order = Array.from(raw.keys()).sort((a, b) => raw[a] - raw[b])
  const out = new Float32Array(n)
  order.forEach((idx, rank) => (out[idx] = rank / (n - 1)))
  return out
}

function weatherMap() {
  const size = 64
  const v = weatherValues(size)
  const data = new Uint8Array(size * size)
  for (let i = 0; i < data.length; i++) data[i] = v[i] * 255
  const tex = new DataTexture(data, size, size, RedFormat, UnsignedByteType)
  tex.minFilter = tex.magFilter = LinearFilter
  tex.wrapS = tex.wrapT = RepeatWrapping
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  return tex
}
