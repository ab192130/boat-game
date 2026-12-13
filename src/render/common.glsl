uniform float uTime, uFlash, uStorm, uDawn, uToon, uDay;
uniform vec3 uLight, uBolt, uHull, uDeckL, uDeckR, uStern, uCabin;
uniform vec3 uSearch, uForward;
uniform vec4 uAxis;
uniform vec2 uSize;
uniform sampler2D uSky;
const vec3 whiteFlash = vec3(.69, .82, 1.);
// Ship lamps; switched off in toon daylight. Uniforms are declared above.
#define incandescent (vec3(1., .316, .041) * (1. - uToon * uDay))
const vec3 searchColor = vec3(1.,.576,.235);
float sat(float x) { return clamp(x, 0., 1.); }
float sq(float x) { return x*x; }
float fifth(float x) { return x*x*x*x*x; }
// A soft-edged flood mounted above the forward windows. The beam follows
// both pitch and bank. All receivers use the same world-space light.
float searchlight(vec3 pos) {
  vec3 delta = pos-uSearch;
  float t = dot(delta,uForward);
  if (t<.02 || t>44.) return 0.;
  vec3 radial = delta-uForward*t;
  float q = dot(radial,radial) / sq(.235 + t*.187);
  return (exp(-q*1.36)+.084*exp(-q*.177)) * (1.-smoothstep(23.,44.,t))/(1.+.0095*t*t);
}
// Approximate in-scattering at the nearest point between the camera ray
// and the beam. Stop the integration at the first opaque surface.
vec3 beamMist(vec3 ray, float distanceToSurface) {
  vec3 origin = cameraPosition-uSearch;
  float b = dot(ray,uForward);
  float f = dot(origin,uForward);
  float r = dot(origin,ray);
  float denom = max(.001,1.-b*b);
  float axial = clamp((f-b*r)/denom,0.,34.);
  float t = axial*b-r;
  float radius=.19+axial*.17;
  float span=min(7.,radius*inversesqrt(denom));
  if(t < -span || t > distanceToSurface+span) return vec3(0.);
  vec3 delta = origin+ray*t-uForward*axial;
  float column = exp(-1.18*dot(delta,delta)/(radius*radius));
  float fraction = smoothstep(-span,span,distanceToSurface-t)-smoothstep(-span,span,-t);
  float energy = .0075 * span * fraction * (1.+2.8*pow(sat(-b),8.));
  return searchColor * (column*energy*(1.-smoothstep(16.,34.,axial))/(1.+.006*axial*axial));
}
vec2 hullSpace(vec2 world) {
  vec2 off = world - uHull.xz;
  return vec2(dot(off,uAxis.xy),dot(off,vec2(-uAxis.y,uAxis.x)));
}
float glint(vec3 ray, vec3 source, float width) {
  vec3 d = ray-source;
  return exp(-dot(d,d)*width);
}
float lightPath(vec3 ray, vec3 source) {
  return max(0.,dot(normalize(ray.xz + vec2(.0001)),normalize(source.xz)));
}
// Painterly palette: the horizon colour of the toon sky, which the fog
// fades into so that distant sea and islands sit inside the sky.
vec3 toonHorizon(vec3 ray) {
  vec3 night = vec3(.04,.068,.105);
  vec3 dawn = mix(vec3(.15,.15,.19), vec3(.3,.19,.15), sat(ray.x*.8+.2));
  // Anime day: pale luminous horizon under a deep saturated zenith.
  vec3 day = vec3(.3,.54,.86);
  return mix(mix(night, dawn, uDawn), day, uDay);
}
// Toon daylight rig shared by solid surfaces: warm sun, blue sky fill.
float dayK() { return uToon * uDay; }
vec3 daySunDir() { return normalize(vec3(.35, .6, -.72)); }
vec3 dayLight(vec3 albedo, vec3 n, float occlusion) {
  float l = dot(n, daySunDir());
  // Two-step toon ramp with a soft edge, warm key over cool shadow.
  float key = smoothstep(-.05, .15, l) * (.75 + .25 * smoothstep(.4, .7, l));
  vec3 sky = mix(vec3(.16,.2,.3), vec3(.34,.48,.72), n.y * .5 + .5);
  return albedo * (vec3(1.45,1.3,1.08) * key + sky * occlusion);
}
vec3 mist(vec3 ray) {
  if (uToon > .5) return toonHorizon(ray) + uFlash * whiteFlash * .12;
  float cloud = pow(lightPath(ray,uLight), 12.);
  return vec3(.036,.06,.096) + uDawn * vec3(.13,.12,.13) + cloud * vec3(.089,.117,.158) +
         uFlash * whiteFlash * (.054 + pow(lightPath(ray,uBolt),50.)*.189);
}
vec3 air(vec3 color, vec3 ray, float d) {
  float density = (.0026 + .001*uStorm) * mix(1., .05, uToon * uDay);
  return mix(color, mist(ray), 1.-exp(-max(0., d - 13.) * density)) + beamMist(ray,d);
}
