import { smooth } from '../simulation/math.ts'

// One weather input, the wind (0 calm, 1 full storm). Everything else the
// weather drives is derived from it here, so sea, clouds, rain, lightning and
// sound always agree with each other.
export class Weather {
  wind = 0
  // Cloud cover on its own: 0 clear sky, 1 full overcast. The wind only
  // sets how fast the clouds move.
  clouds = 0
  // The world clock: hour of the day, 0-24. It runs on its own (see advance)
  // and everything that depends on the time of day reads it.
  hour = 10
  // Game hours per real minute (0 stops the clock).
  rate = 1

  advance(seconds: number) {
    this.hour = (this.hour + (seconds / 60) * this.rate + 24) % 24
  }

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
