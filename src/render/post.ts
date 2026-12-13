import {
  HalfFloatType,
  Mesh,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type Scene,
  type PerspectiveCamera,
} from 'three'
import { clipCamera, fullScreen, type World } from './world.ts'
import film from './film.glsl?raw'

const blur = `
uniform sampler2D source;
uniform vec2 size;
uniform float cut;
void main() {
  vec2 d = .84/size;
  vec3 c = texture2D(source,vUv+d).rgb + texture2D(source,vUv-d).rgb +
           texture2D(source,vUv+vec2(d.x,-d.y)).rgb + texture2D(source,vUv+vec2(-d.x,d.y)).rgb;
  c = min(c*.25,vec3(12.));
  float power = max(max(c.r,c.g),c.b);
  c *= mix(1.,smoothstep(.32,1.48,power),cut);
  gl_FragColor = vec4(c,1.);
}`
// Light shafts (screen-space volumetric light scattering, as Unreal's
// "light shafts"): bright sky around the sun is smeared radially towards the
// sun's screen position, so anything dark in front of it (palms, the mast,
// the island, cloud edges) cuts visible beams out of the light.
const shafts = `
uniform sampler2D source;
uniform vec2 sunUv;
uniform float aspect;
uniform float uRayLength;
void main() {
  vec2 toSun = sunUv - vUv;
  const int STEPS = 48;
  vec2 step = toSun / float(STEPS) * .92;
  // Per-pixel jitter of the start hides the banding of 48 discrete steps.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  vec2 uv = vUv + step * jitter;
  float decay = 1., sum = 0.;
  for (int i = 0; i < STEPS; i++) {
    vec3 c = texture2D(source, uv).rgb;
    float lum = dot(c, vec3(.2126, .7152, .0722));
    // Only the bright sky near the sun emits.
    vec2 d = (uv - sunUv) * vec2(aspect, 1.);
    float near = exp(-dot(d, d) * 9.);
    // The sun's disc and halo outshine white cloud, so clouds block, not emit.
    sum += smoothstep(1.02, 1.7, lum) * near * decay;
    decay *= uRayLength;
    uv += step;
  }
  gl_FragColor = vec4(vec3(sum / float(STEPS)), 1.);
}`
export class Lens {
  private renderer: WebGLRenderer
  private world: World
  private frame: WebGLRenderTarget
  private pyramid: WebGLRenderTarget[]
  private bloom: Mesh<import('three').BufferGeometry, ShaderMaterial>
  private final: Mesh
  private wet = { value: 0 }
  private iris = { value: 1 }
  private shadow = 0
  private rays: WebGLRenderTarget
  private rayPass: Mesh<import('three').BufferGeometry, ShaderMaterial>
  private sunOn = { value: 0 }
  private sunUv = { value: new Vector2() }
  private sun = new Vector3()

  constructor(renderer: WebGLRenderer, world: World, hdr: boolean) {
    this.renderer = renderer
    this.world = world
    const type = hdr ? HalfFloatType : UnsignedByteType
    this.frame = new WebGLRenderTarget(1, 1, { type, depthBuffer: true, samples: 4 })
    this.pyramid = Array.from(
      { length: 5 },
      () => new WebGLRenderTarget(1, 1, { type, depthBuffer: false }),
    )
    this.bloom = fullScreen(blur, {
      source: { value: null },
      size: { value: new Vector2() },
      cut: { value: 0 },
    })
    this.rays = new WebGLRenderTarget(1, 1, { type, depthBuffer: false })
    this.rayPass = fullScreen(shafts, {
      source: { value: this.frame.texture },
      sunUv: this.sunUv,
      aspect: { value: 1 },
      uRayLength: world.uRayLength,
    })
    this.final = fullScreen(film, {
      ...world,
      frame: { value: this.frame.texture },
      tight: { value: this.pyramid[1].texture },
      broad: { value: this.pyramid[3].texture },
      halo: { value: this.pyramid[4].texture },
      uIris: this.iris,
      rays: { value: this.rays.texture },
      uSunOn: this.sunOn,
      uSunUv: this.sunUv,
      uRayStrength: world.uRayStrength,
      uRayStyle: world.uRayStyle,
      uRayBands: world.uRayBands,
      uRayFan: world.uRayFan,
      uWet: this.wet,
    })
  }
  resize(w: number, h: number) {
    this.world.uSize.value.set(w, h)
    this.renderer.setSize(w, h, false)
    this.frame.setSize(w, h)
    this.rays.setSize(Math.max(1, Math.round(w / 3)), Math.max(1, Math.round(h / 3)))
    this.rayPass.material.uniforms.aspect.value = w / h
    for (const dest of this.pyramid) {
      w = Math.max(1, Math.round(w * 0.5))
      h = Math.max(1, Math.round(h * 0.5))
      dest.setSize(w, h)
    }
  }
  render(scene: Scene, camera: PerspectiveCamera, dt: number) {
    const { renderer, world } = this
    const flash = world.uFlash.value
    this.shadow = Math.max(flash, this.shadow * Math.exp(-dt * 2.32))
    this.iris.value = 1 / (1 + 0.265 * this.shadow)
    this.wet.value = Math.max(world.uAxis.value.w, this.wet.value * Math.exp(-dt * 0.65))
    // No drops on the lens in clear toon daylight.
    if (world.uToon.value > 0.5 && world.uDay.value > 0.5) this.wet.value = 0
    renderer.setRenderTarget(this.frame)
    renderer.render(scene, camera)
    const uniforms = this.bloom.material.uniforms
    let from = this.frame
    for (const dest of this.pyramid) {
      uniforms.size.value.set(from.width, from.height)
      uniforms.cut.value = from === this.frame ? 1 : 0
      uniforms.source.value = from.texture
      renderer.setRenderTarget(dest)
      renderer.render(this.bloom, clipCamera)
      from = dest
    }
    // Sun on screen: only in clear toon daylight, fading as it leaves the frame.
    const f = world.uClear.value
    const up = Math.min(1, Math.max(0, (world.uSunDir.value.y + 0.02) / 0.06))
    const day = world.uToon.value * up * Math.min(1, Math.max(0, (f - 0.35) / 0.55))
    // Same fixed sun as daySunDir() in common.glsl and the sky disc.
    this.sun.copy(world.uSunDir.value).multiplyScalar(camera.near * 20).add(camera.position).project(camera)
    const ahead = this.sun.z < 1
    const off = Math.max(Math.abs(this.sun.x), Math.abs(this.sun.y))
    this.sunOn.value = ahead ? day * (1 - Math.min(1, Math.max(0, (off - 1) / 0.6))) : 0
    if (this.sunOn.value > 0.001) {
      this.sunUv.value.set(this.sun.x * 0.5 + 0.5, this.sun.y * 0.5 + 0.5)
      renderer.setRenderTarget(this.rays)
      renderer.render(this.rayPass, clipCamera)
    }
    renderer.setRenderTarget(null)
    renderer.render(this.final, clipCamera)
  }
}
