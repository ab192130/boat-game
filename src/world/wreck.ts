import {
  BoxGeometry,
  CapsuleGeometry,
  Group,
  Mesh,
  type Object3D,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three'
import common from '../render/common.glsl?raw'
import type { World } from '../render/world.ts'
import type { Sea } from '../ocean/spectrum.ts'
import type { Night, Target } from '../simulation/night.ts'
import { makeGlow } from './island.ts'

// People, cargo and the overturned hull are almost black at night. They show
// in lightning, under the boat's searchlight and in the red light of the
// flare. Reflective tape on the life jackets catches the searchlight first.
const litVertex = `
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.);
  vPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}`

const litFragment = `
uniform vec3 uColor;
uniform float uTape;
uniform vec4 uFlare;
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 eye = cameraPosition - vPos;
  float dist = length(eye);
  eye /= dist;
  float moon = sat(dot(n, uLight)) * .16 + .04;
  float bolt = sat(dot(n, normalize(uBolt))) * .9 + .3;
  vec3 color = uColor * (moon + whiteFlash * uFlash * bolt * 3.);
  float search = searchlight(vPos);
  color += uColor * searchColor * search * 6.;
  // Retroreflective bands send the searchlight straight back.
  float band = step(.72, fract(vPos.y * 2.6)) * uTape;
  color += vec3(.9, .95, 1.) * band * (search * 14. + uFlash * .8);
  // The boat's own deck lamps light those taken aboard.
  vec3 l = uDeckL - vPos, r = uDeckR - vPos;
  color += uColor * incandescent * (.6 / (1. + dot(l, l) * .8) + .6 / (1. + dot(r, r) * .8)) * (.35 + .65 * sat(dot(n, normalize(l + r))));
  // The flare lights everything floating near it.
  vec3 toFlare = uFlare.xyz - vPos;
  float near = 1. / (1. + dot(toFlare, toFlare) * .06);
  color += uColor * vec3(1., .16, .08) * near * uFlare.w * .5 * (.3 + .7 * sat(dot(n, normalize(toFlare))));
  gl_FragColor = vec4(air(color, -eye, dist), 1.);
}`

function lit(world: World, flare: { value: number[] }, color: [number, number, number], tape = 0) {
  return new ShaderMaterial({
    uniforms: { ...world, uColor: { value: color }, uTape: { value: tape }, uFlare: flare },
    vertexShader: litVertex,
    fragmentShader: common + litFragment,
  })
}

function figure(jacket: ShaderMaterial, skin: ShaderMaterial) {
  const body = new Group()
  const torso = new Mesh(new CapsuleGeometry(0.26, 0.6, 4, 10), jacket)
  torso.position.y = 0.45
  const head = new Mesh(new SphereGeometry(0.15, 12, 8), skin)
  head.position.y = 1.08
  // One arm raised: someone waving from the water.
  const arm = new Mesh(new CapsuleGeometry(0.07, 0.55, 3, 6), jacket)
  arm.position.set(0.3, 1.05, 0)
  arm.rotation.z = -0.35
  body.add(torso, head, arm)
  return body
}

// Free spots on the after deck, in the boat's own frame (bow towards -Z).
const deckSlots = [
  [-0.75, 4.4],
  [0.75, 4.4],
  [-0.75, 3.3],
  [0.75, 3.3],
]
const deckLevel = 1.05

export function makeWreck(world: World, night: Night, boat: Object3D) {
  const group = new Group()
  const flare = { value: [0, 0, 0, 1] }
  const jacket = lit(world, flare, [0.62, 0.2, 0.05], 1)
  const skin = lit(world, flare, [0.35, 0.26, 0.21])
  const wood = lit(world, flare, [0.3, 0.2, 0.11])
  const steel = lit(world, flare, [0.06, 0.065, 0.07])

  const people = new Map<Target, Group>()
  const crates = new Map<Target, Mesh>()
  const crate = new BoxGeometry(1.1, 0.75, 0.9)
  let cx = 0,
    cz = 0
  for (const target of night.targets) {
    cx += target.x / night.targets.length
    cz += target.z / night.targets.length
    if (target.kind === 'person') {
      const body = figure(jacket, skin)
      people.set(target, body)
      group.add(body)
    } else {
      const box = new Mesh(crate, wood)
      crates.set(target, box)
      group.add(box)
    }
  }

  // The overturned hull, keel up, settling by the stern.
  const hull = new Mesh(new BoxGeometry(3.2, 1.6, 9.5), steel)
  hull.rotation.set(0.12, 0.6, 2.9)
  group.add(hull)

  // A hand flare on the hull: the mark to remember once lightning has passed.
  const glow = makeGlow(world, [1, 0.12, 0.05], 40)
  group.add(glow.points)

  // On deck, those taken aboard stand or sit in the boat's own frame.
  const onDeck: Object3D[] = []
  for (let i = 0; i < deckSlots.length; i++) {
    const slot = new Group()
    const [x, z] = deckSlots[i]
    slot.position.set(x, deckLevel, z)
    slot.add(figure(jacket, skin))
    const box = new Mesh(crate, wood)
    box.position.y = 0.37
    slot.add(box)
    slot.visible = false
    boat.add(slot)
    onDeck.push(slot)
  }

  const rail = new Vector3()
  return {
    group,
    update(time: number, sea: Sea) {
      const water = (x: number, z: number) => sea.height(x, z)
      hull.position.set(cx + 2, water(cx + 2, cz + 1) - 0.4, cz + 1)
      const flicker = 0.75 + 0.25 * Math.sin(time * 23) * Math.sin(time * 7.3)
      // Held up at the end of the hull, above the people around it.
      const fx = cx - 1,
        fz = cz + 4.5
      glow.points.position.set(fx, hull.position.y + 2.2, fz)
      glow.material.uniforms.uOn.value = flicker
      flare.value = [fx, hull.position.y + 2.2, fz, flicker * 1.4]

      for (const [target, body] of people) {
        body.visible = target.fate === 'water' || target.fate === 'boarding'
        if (!body.visible) continue
        const bob = Math.sin(time * 1.7 + target.x) * 0.08
        body.position.set(target.x, water(target.x, target.z) - 0.55 + bob, target.z)
        body.rotation.y = time * 0.1 + target.z
        if (target.fate === 'boarding') {
          // Swim to the side and climb the rail.
          rail.set(1.9, 0.6, 1).applyMatrix4(boat.matrixWorld)
          const p = night.progress
          body.position.lerp(rail, Math.min(1, p * 1.4))
          body.position.y += Math.max(0, p - 0.6) * 1.6
        }
      }
      for (const [target, box] of crates) {
        box.visible = target.fate === 'water' || target.fate === 'boarding'
        if (!box.visible) continue
        box.position.set(target.x, water(target.x, target.z) - 0.15, target.z)
        box.rotation.set(Math.sin(time + target.x) * 0.15, target.z, Math.cos(time * 0.8) * 0.12)
        if (target.fate === 'boarding') {
          rail.set(1.9, 0.9, 1).applyMatrix4(boat.matrixWorld)
          box.position.lerp(rail, night.progress)
        }
      }
      const aboard = night.aboard
      onDeck.forEach((slot, i) => {
        const who = aboard[i]
        slot.visible = !!who
        if (!who) return
        slot.children[0].visible = who.kind === 'person'
        slot.children[1].visible = who.kind === 'crate'
      })
    },
  }
}
