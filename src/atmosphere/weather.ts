import { smooth } from '../simulation/math.ts'

// One weather input, the wind (0 calm, 1 full storm). Everything else the
// weather drives is derived from it here, so sea, clouds, rain, lightning and
// sound always agree with each other.
export class Weather {
  wind = 1
  // Cloud cover on its own: 0 clear sky, 1 full overcast. The wind only
  // sets how fast the clouds move.
  clouds = 1
  // Hour of the day (0-24) when set by hand; otherwise the night clock runs it.
  hour: number | null = null

  // How fair the weather is: 1 a calm clear day, 0 the full storm. The
  // existing systems (sea, encounters, lightning, sky) read this value.
  get fair() {
    return 1 - smooth(0, 1, this.wind)
  }

  // Rain comes from the clouds, not the wind: none under broken cloud, it
  // starts as the sky closes over (0.6) and is heaviest under full overcast.
  get rain() {
    return smooth(0.6, 1, this.clouds)
  }

  // Thunderstorms need the thickest cloud.
  get thunder() {
    return this.clouds > 0.85
  }
}
