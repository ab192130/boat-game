import {
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
} from 'three'
import type { World } from '../render/world.ts'
import { randomStream } from '../simulation/math.ts'
import common from '../render/common.glsl?raw'

// Drops are distributed in a moving volume, with velocity projected into
// the camera plane. Near streaks leave the frame much faster than distant ones.
export function rain(world: World, compact: boolean) {
  const geom = new InstancedBufferGeometry()
  const rand = randomStream(676)
  const count = compact ? 20700 : 37100
  geom.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3))
  geom.setIndex([0, 1, 2, 2, 1, 3])
  const seeds = new Float32Array(count * 4)
  for (let i = 0; i < seeds.length; i++) seeds[i] = rand()
  geom.setAttribute('seed', new InstancedBufferAttribute(seeds, 4))
  geom.instanceCount = count
  const mesh = new Mesh(
    geom,
    new ShaderMaterial({
      uniforms: world,
      transparent: true,
      depthWrite: false,
      vertexShader:
        common +
        `
      attribute vec4 seed;
      varying vec2 line;
      varying vec4 tint;
      void main(){
        vec3 extent=vec3(54.,31.,54.);
        // The wind slants the rain: near vertical in calm air.
        float slant=mix(1.,.15,uFair);
        vec3 fall=vec3((-9.-seed.w*2.1)*slant,-19.-seed.w*6.,(6.2+seed.w*2.)*slant);
        vec3 delta = seed.xyz*extent + fall*uTime - cameraPosition;
        delta.x += sin(uTime*1.03+seed.z*5.)*.59;
        vec3 center=mod(delta,extent)-extent*.5;
        vec3 world=cameraPosition+center;
        vec3 pos=mat3(viewMatrix)*center;
        vec3 vel=mat3(viewMatrix)*fall;
        float d=-pos.z;
        // Toon rain reads as long painted streaks; the realistic night keeps
        // the short glints.
        float duration=(.006 + seed.w*seed.w*.008)*mix(1.,2.6,uToon);
        vec2 hat = normalize(vec2(vel.y,-vel.x)+.0001);
        vec3 p = pos + vel * (position.y*duration*.5);
        float pixel = max(.01,d)/(uSize.y*projectionMatrix[1][1]);
        float radius = max(.0021,pixel*(.9+seed.w*.66)*mix(1.,1.5,uToon));
        p.xy+=hat*position.x*radius;
        line=position.xy;
        float alpha=smoothstep(.98,3.34,d)*(1.-smoothstep(16.,26.,length(center)));
        float lit = exp(-.64*min(length(world-uDeckL),length(world-uDeckR)));
        // By toon day the drops are pale against the grey sky, lit by the day.
        vec3 drop = mix(vec3(.34,.456,.64), vec3(.78,.84,.94)*(.35+.65*uDay), uToon);
        tint = vec4(drop*(.62+uFlash*1.24)+vec3(2.7,1.2,.3)*lit,
          alpha*(.041+.112*seed.w*seed.w)*(.62+uStorm*.49)*uRain*mix(1.,3.2,uToon));
        tint.rgb+=searchlight(world)*searchColor*5.32;
        gl_Position = projectionMatrix*vec4(p,1.);
      }`,
      fragmentShader: `
      varying vec2 line;
      varying vec4 tint;
      void main(){
        float alpha=(1.-abs(line.x))*(1.-line.y*line.y);
        gl_FragColor=vec4(tint.rgb,tint.a*alpha);
      }`,
    }),
  )
  mesh.frustumCulled = false
  mesh.renderOrder = 5
  return mesh
}
