uniform sampler2D uSpray;
uniform float uToon, uDay, uFair;
varying vec4 vColor;
varying vec3 vRotate;
void main() {
  vec2 p = vec2(gl_PointCoord.x,1.-gl_PointCoord.y)-.5;
  // Toon daylight: spray is drawn as flat near-white blobs with crisp edges
  // (cartoon splash), not soft grey photographic mist.
  float toon = uToon;
  #ifdef PLUME
    vec2 uv = mat2(vRotate.x,vRotate.y,-vRotate.y,vRotate.x)*vec2(p.x*vRotate.z,p.y)+.5;
    float mask = texture2D(uSpray,uv,-.65).r;
    mask *= .29 + 4.21*mask;
    float a = min(.88,vColor.a * mask * .39 * (1.-smoothstep(.39,.5,length(p))));
    // Two flat tones cut from the plume mask.
    // Small, sparse flat puffs: big cut-out plumes read as paper patches.
    float cut = smoothstep(.42, .47, mask * (1. - smoothstep(.18, .32, length(p))));
    a = mix(a, cut * min(1., vColor.a * 1.4) * .6, toon);
  #else
    float a = vColor.a * (1.-smoothstep(.04,.245,dot(p,p)));
    float disc = 1. - smoothstep(.12, .15, length(p));
    a = mix(a, disc * min(1., vColor.a * 2.), toon);
  #endif
  vec3 white = mix(vec3(.36,.45,.58) * .55, vec3(.93,.97,.98), smoothstep(.05, .5, uDay));
  // Spray belongs to wind and rough water: on a calm drawn sea it all but goes.
  a *= mix(1., .15 + .85 * (1. - uFair), toon);
  gl_FragColor = vec4(mix(vColor.rgb, white, toon), a);
}
