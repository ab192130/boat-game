uniform sampler2D uSpray;
uniform float uToon, uDay;
varying vec4 vColor;
varying vec3 vRotate;
void main() {
  vec2 p = vec2(gl_PointCoord.x,1.-gl_PointCoord.y)-.5;
  // Toon daylight: spray is drawn as flat near-white blobs with crisp edges
  // (cartoon splash), not soft grey photographic mist.
  float toon = uToon * smoothstep(.15, .5, uDay);
  #ifdef PLUME
    vec2 uv = mat2(vRotate.x,vRotate.y,-vRotate.y,vRotate.x)*vec2(p.x*vRotate.z,p.y)+.5;
    float mask = texture2D(uSpray,uv,-.65).r;
    mask *= .29 + 4.21*mask;
    float a = min(.88,vColor.a * mask * .39 * (1.-smoothstep(.39,.5,length(p))));
    // Two flat tones cut from the plume mask.
    float cut = smoothstep(.3, .36, mask * (1. - smoothstep(.3, .5, length(p))));
    a = mix(a, cut * min(1., vColor.a * 2.2) * .85, toon);
  #else
    float a = vColor.a * (1.-smoothstep(.04,.245,dot(p,p)));
    float disc = 1. - smoothstep(.2, .23, length(p));
    a = mix(a, disc * min(1., vColor.a * 2.5), toon);
  #endif
  vec3 white = vec3(.93,.97,.98) * (.35 + .65 * uDay);
  gl_FragColor = vec4(mix(vColor.rgb, white, toon), a);
}
