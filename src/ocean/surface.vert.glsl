uniform sampler2D uSw, uCh, uRi, uWash;
uniform vec2 uOrigin;
uniform float uInvSize;
varying vec3 vWorld;
varying vec4 vWater;
varying vec2 vSmall;
varying float vChop, vLight;
uniform vec4 uWave, uRidge;
varying vec4 vRogue;
varying float vCalm;
uniform vec4 uIsles[4];
uniform vec2 uLee;

// Calm water downwind of each island. Must match `shelter()` in
// src/world/archipelago.ts, which the hull uses.
float shelter(vec2 p) {
  float s = 0.;
  for (int i = 0; i < 4; i++) {
    vec4 isle = uIsles[i];
    if (isle.z <= 0.) continue;
    vec2 r = p - isle.xy;
    float along = dot(r, uLee);
    float across = abs(r.x*uLee.y - r.y*uLee.x);
    float len = isle.z*7.;
    float width = isle.z*(1. + along/len*.6);
    float lee = smoothstep(-isle.z*.3, isle.z*.4, along)
      * (1. - smoothstep(len*.6, len, along))
      * (1. - smoothstep(width*.75, width*1.1, across));
    float near = 1. - smoothstep(isle.z*1.1, isle.z*1.6, length(r));
    s = max(s, max(lee, near));
  }
  return 1. - .85*s;
}

// Same asymmetric crest and drawdown as RogueWave.height. Differentiate
// along both axes, including the lateral curvature of the breaking lip.
float rogue(vec2 point) {
  vRogue = vec4(0.);
  if (uRidge.y <= 0.) return 0.;
  vec2 n = uWave.zw, across = vec2(-n.y,n.x);
  vec2 p = point - uWave.xy;
  float s = dot(p,across);
  float t = uRidge.z;
  vec4 a = vec4(.018*s+.4*t, .063*s-t, .025*s-.55*t, .088*s+t);
  vec4 f = sin(a), g = cos(a);
  float d = dot(p,n) - uRidge.x + 12.*f.x + 3.6*f.y;
  float bend = .216*g.x + .2268*g.y;
  float ridge = .96 + .092*f.z + .029*f.w;
  float width = d<0. ? 78. : 136.;
  vec3 pos = vec3(d,d+129.,d-212.);
  vec3 inv = 1./vec3(width,59.,87.);
  vec3 w = exp(-pos*pos*inv*inv) * uRidge.y;
  vec3 terms = w * vec3(ridge,-.122,-.054);
  float slope = -2.*dot(terms,pos*inv*inv);
  float crossSlope = slope*bend + w.x*(.0023*g.z+.002552*g.w);
  vRogue = vec4(-n*slope-across*crossSlope, terms.x, d);
  return dot(terms,vec3(1.));
}

vec3 displace(sampler2D field, vec2 uv, int channel) {
  vec3 d = texture2D(field, uv + .5/128.).grb;
  #ifdef ENCODED
  d = (d - .5) * SCALES[channel];
  #endif
  return d;
}

// The swell grid is coarse enough that plain bilinear interpolation creates
// visible creases at cell boundaries. Reconstruct a cubic B-spline with four
// hardware-filtered taps, keeping the slope continuous across the crown.
vec3 swell(vec2 uv) {
  vec2 grid = uv*128.;
  vec2 t = fract(grid), s=1.-t;
  vec2 a = s*s*s/6., d = t*t*t/6.;
  vec2 b = (4.-6.*t*t+3.*t*t*t)/6.;
  vec2 w = a+b;
  vec2 first = (floor(grid)-a/w+.5)/128.;
  vec2 last = (floor(grid)+d/(1.-w)+1.5)/128.;
  vec3 lo = mix(texture2D(uSw,vec2(last.x,first.y)).grb,texture2D(uSw,first).grb,w.x);
  vec3 hi = mix(texture2D(uSw,last).grb,texture2D(uSw,vec2(first.x,last.y)).grb,w.x);
  vec3 v = mix(hi,lo,w.y);
  #ifdef ENCODED
  v = (v-.5)*SCALES.x;
  #endif
  return v;
}
void main() {
  vec2 right = normalize(vec2(viewMatrix[0][0],viewMatrix[2][0]));
  vec2 p = cameraPosition.xz + mat2(right, vec2(-right.y,right.x)) * position.xz;
  float dist = length(position.xz);
  float calm = shelter(p);
  vCalm = calm;
  vec3 large = swell(p / SPAN0) * calm;
  vec2 q = p + large.xz;
  vec3 chop = displace(uCh, q / SPAN1, 1) * (1.-smoothstep(68.,270.,dist)) * (.3 + .7*calm);
  vec2 fine = q + chop.xz;
  vec3 rip = displace(uRi, fine / SPAN2, 2) * (1.-smoothstep(5.,33.,dist));
  vec3 world = vec3(p.x,0.,p.y) + large + chop + rip;
  vec2 local = hullSpace(world.xz);
  float speed = smoothstep(0.,9.,abs(uAxis.z));
  vec3 wake = wakeField(uWash, (world.xz - uOrigin)*uInvSize);
  float ridge = abs(local.x) - (2.0 - smoothstep(2.,6.65,-local.y)*2.);
  float bow = exp(-sq((local.y+3.45)*.35) - sq((ridge-.26)*1.57));
  float height = bow * .39 * speed + .225*wake.g + (.062 + rip.y*2.6+chop.y*.38)*wake.b;
  // Part the water at the running hull and let severe breakers wash over it.
  float recess = (1.-smoothstep(-.4,.19,ridge)) * (1.-smoothstep(6.,6.65,abs(local.y)));
  world.y += height - recess*.1 + rogue(world.xz) * calm;
  vRogue.xyz *= calm;
  // Test the path towards the break in the clouds. A low grazing light
  // leaves neighbouring troughs in the shadow of the taller swells.
  vec2 ray = normalize(uLight.xz);
  vec2 bias = vec2(.5/128.);
  float h1=texture2D(uSw,(p+ray*4.2)/SPAN0+bias).r;
  float h2=texture2D(uSw,(p+ray*10.5)/SPAN0+bias).r;
  float h3=texture2D(uSw,(p+ray*21.)/SPAN0+bias).r;
  #ifdef ENCODED
  h1=(h1-.5)*SCALES.x;
  h2=(h2-.5)*SCALES.x;
  h3=(h3-.5)*SCALES.x;
  #endif
  float occluder=max(max(h1-.835,h2-2.11),h3-4.28);
  vLight=smoothstep(-1.73,.84,world.y-occluder);
  vWorld = world;
  vWater = vec4(p,q);
  vSmall = fine;
  vChop = chop.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
}
