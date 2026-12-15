import { AnimationMixer, Group, Mesh, MeshBasicMaterial, type Object3D } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Isle } from './archipelago.ts'

// Gulls wheeling over the islands: the three.js example stork (a morph-target
// wing-flap loop), painted a flat gull white so it reads as a toy-world bird.
// They circle their island only; they do not follow the boat.
interface Gull {
  node: Object3D
  mixer: AnimationMixer
  cx: number
  cz: number
  r: number
  h: number
  speed: number
  phase: number
}

export class Gulls {
  readonly group = new Group()
  private gulls: Gull[] = []
  // The model's painted vertex colours, lightened towards gull white.
  private material = new MeshBasicMaterial({ color: 0xffffff, vertexColors: true })

  constructor(isles: readonly Isle[]) {
    let seed = 11
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    new GLTFLoader().load('models/gull.glb', (gltf) => {
      const source = gltf.scene.getObjectByProperty('isMesh', true) as Mesh
      // The clip targets the loaded mesh by its id; retarget it to whichever
      // mesh the mixer drives, so every copy flaps.
      const clip = gltf.animations[0].clone()
      for (const track of clip.tracks) track.name = '.' + track.name.split('.').pop()
      for (const isle of isles)
        for (let i = 0; i < 4; i++) {
          const mesh = new Mesh(source.geometry, this.material)
          mesh.morphTargetInfluences = [...(source.morphTargetInfluences ?? [])]
          mesh.morphTargetDictionary = source.morphTargetDictionary
          mesh.scale.setScalar(0.028)
          mesh.frustumCulled = false
          const node = new Group()
          node.add(mesh)
          this.group.add(node)
          const mixer = new AnimationMixer(mesh)
          const action = mixer.clipAction(clip)
          action.time = rand() * clip.duration
          action.timeScale = 0.8 + rand() * 0.4
          action.play()
          this.gulls.push({
            node,
            mixer,
            cx: isle.x + (rand() - 0.5) * isle.radius,
            cz: isle.z + (rand() - 0.5) * isle.radius,
            r: 35 + rand() * 45,
            h: 28 + rand() * 18,
            speed: (0.1 + rand() * 0.08) * (rand() < 0.5 ? 1 : -1),
            phase: rand() * 6.28,
          })
        }
    })
  }

  update(time: number, dt: number, day: number, visible: boolean) {
    this.group.visible = visible
    if (!visible) return
    // Bright white by day, a dim grey at dusk and night.
    this.material.color.setRGB(1, 1, 1).multiplyScalar(0.25 + 0.75 * day)
    for (const g of this.gulls) {
      g.mixer.update(dt)
      const a = time * g.speed + g.phase
      g.node.position.set(
        g.cx + Math.cos(a) * g.r,
        g.h + Math.sin(time * 0.4 + g.phase) * 2,
        g.cz + Math.sin(a) * g.r,
      )
      // Face along the circle (the model flies towards +Z), banking inwards.
      const dx = -Math.sin(a) * Math.sign(g.speed)
      const dz = Math.cos(a) * Math.sign(g.speed)
      g.node.rotation.set(0, Math.atan2(dx, dz), 0)
      g.node.rotateZ(-Math.sign(g.speed) * 0.3)
    }
  }
}
