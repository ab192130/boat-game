uniform sampler2D uN0, uN1, uN2, uFoam, uWash;
uniform vec4 uIsles[4];
// Sea stacks: x, z, waterline radius (0 = unused).
uniform vec4 uStacks[32];
uniform sampler2D uShore;
uniform float uFoamLift, uFoamCrest, uFoamWake, uFoamSurf;
// Signed distance (roughly) to island i's coastline; see shoreTable().
float isleShore(vec4 isle, float row, vec2 p) {
  vec2 d = p - isle.xy;
  float f = texture2D(uShore, vec2(atan(d.y, d.x) / 6.2831853 + .5, row)).r * 2.;
  return length(d) - isle.z * f * .92;
}
// True distance to island i's coast from the baked, blurred field; the
// polar estimate outside the baked tile. Keep in sync with shoreExtent().
uniform sampler2D uShoreSdf;
uniform sampler2D uLines;
uniform float uLineSize, uLineCalm, uLineReach, uLineClear;
float isleDist(vec4 isle, float i, vec2 p) {
  float e = isle.z * 1.6 + 200.;
  vec2 uv = (p - isle.xy) / (2. * e) + .5;
  if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) return isleShore(isle, (i + .5) / 4., p);
  uv.x = clamp(uv.x, .5 / 256., 1. - .5 / 256.);
  return texture2D(uShoreSdf, vec2((i + uv.x) / 4., uv.y)).r * 280. - 40.;
}
// Distance to the nearest sea stack's waterline; its radius in r.
float stackDist(vec2 p, out float r, out vec2 c) {
  float d = 1e5;
  r = 1.;
  c = vec2(0.);
  for (int i = 0; i < 32; i++) {
    vec4 s = uStacks[i];
    if (s.z <= 0.) continue;
    float e = length(p - s.xy) - s.z;
    if (e < d) { d = e; r = s.z; c = s.xy; }
  }
  return d;
}
uniform vec2 uOrigin;
uniform float uInvSize;
varying vec3 vWorld;
varying vec4 vWater;
varying vec2 vSmall;
varying float vChop, vLight;
uniform vec4 uWave, uRidge;
varying vec4 vRogue;
varying float vCalm;
uniform sampler2D uWhale, uJellies, uRuins;
uniform vec4 uEncounter;

vec3 reflectedSky(vec3 r) {
  float t = max(.0, r.y);
  float h = smoothstep(-.16,.13,r.y);
  float s = lightPath(r,uLight);
  vec2 reflectedUV = vec2(.64+.19*r.x+.13*r.z,.13+t*.84);
  float pattern = textureLod(uSky,reflectedUV,3.5).g;
  float front = pow(s,18.);
  float bolt = pow(lightPath(r,uBolt), 60.);
  vec3 base = vec3(.026,.052,.094) + vec3(.139,.179,.228)*exp(-t*6.);
  base += vec3(.24,.32,.44)*front*exp(-abs(t-.18)*3.4);
  base += vec3(.44,.58,.74)*glint(r,uLight,58.);
  base += whiteFlash * uFlash * (.094 + bolt * .74 + glint(r,uBolt,126.)*2.1);
  // The lower hemisphere reflects the surrounding water and distant foam.
  // Keep its blue bounce in grazing reflections between overlapping swells.
  vec3 bounce = vec3(.0085,.025,.039) + vec3(.024,.031,.041)*front;
  return mix(bounce * (1.+uFlash*.8),base,h) * (.59 + pattern*.91);
}
float lamp(vec3 delta, vec3 n, vec3 eye) {
  float d = dot(delta,delta);
  vec3 light = delta * inversesqrt(.001+d);
  float a = sat(dot(n,normalize(eye + light)));
  return (pow(a,193.)*21. + pow(a,29.)*.38 + .037*sat(dot(n,light))) / (1. + d*.98);
}
void main() {
  vec3 toEye = cameraPosition - vWorld;
  float dist = length(toEye);
  vec3 eye = toEye / dist;
  // At a silhouette, one pixel may straddle two surfaces metres apart.
  // A geometric derivative there can erase an entire wave band in one row
  // of pixels. Limit the sample footprint in metres before selecting mips.
  float px = dist / uSize.y;
  float area = max(length(dFdx(vWater.xy)),length(dFdy(vWater.xy)));
  float mip = log2(128. * clamp(area,.85*px,5.1*px));
  vec4 w0 = textureLod(uN0,vWater.xy/SPAN0 + .5/128.,mip-log2(SPAN0));
  vec4 w1 = textureLod(uN1,vWater.zw/SPAN1 + .5/128.,mip-log2(SPAN1));
  vec4 w2 = textureLod(uN2,vSmall/SPAN2 + .5/128.,mip-log2(SPAN2));
  vec2 n0 = (w0.rg-.5)/.31 * vCalm;
  vec2 n1 = (w1.rg-.5)/.31 * (.3 + .7*vCalm);
  vec2 n2 = (w2.rg-.5)/.31;
  // Wind and rain run across the steep face as well as over the horizontal
  // water. Give the fine ripples a vertical coordinate to break up streaks.
  vec2 windUV = vSmall + vec2(.413,-.682)*vWorld.y + .24*n1;
  vec2 tiny = textureLod(uN2, windUV.yx*.675 + uTime * vec2(.077,-.032),mip-1.05).gr - .5;
  vec2 rain = textureLod(uN2, (vSmall-.54*n1)*.928 + uTime*vec2(.072,.313),mip-.66).rg - .5;
  vec2 local = hullSpace(vWorld.xz);
  vec2 eddy = n1*.76+n2*.32;
  vec3 wake = wakeField(uWash, (vWorld.xz - uOrigin + eddy)*uInvSize);
  float speed = smoothstep(.3,9.,abs(uAxis.z));
  float rim = abs(local.x) - (2.02 - 2.*smoothstep(2.,6.65,-local.y));
  float along = 1.-smoothstep(5.8,6.9,abs(local.y));
  float side = exp(-sq((rim-.33)*.84))*along;
  float churn = max(max(wake.r,wake.g),side * (.23+.77*speed));
  // A hull lying still rocks in the swell and keeps a broken ring of lapping
  // foam around it; it thins out once the boat is under way.
  float ring = exp(-sq((rim - .9) * .38)) * (1. - smoothstep(6.2, 9.5, abs(local.y)));
  float lap = smoothstep(.35, .75, .5 + .5 * sin(uTime * 1.7 + local.y * .9 + n1.x * 6.)) * .5 + .5;
  // By toon day the drawn ripple rings below take its place.
  churn = max(churn, ring * lap * (1. - speed) * .45 * (1. - dayK()) * smoothstep(.3, .65, .5 + n1.y * 1.4));
  float shipShadow = (1.-smoothstep(0.,2.3,rim)) * (1.-smoothstep(5.8,8.5,abs(local.y)));
  vec2 slope = n0 + n1*(.78 + .67*w0.b) + n2*(.82+.51*w1.b) + tiny*1.48 + rain*1.04;
  // At a grazing angle the horizontal ripple map is squeezed into thin
  // stripes. Resolve the wind roughness along the height of the wave front.
  vec2 longSlope = n0 + .72*n1 + vRogue.xy;
  float facing = dot(eye,normalize(vec3(longSlope.x,1.,longSlope.y)));
  float grazing = (1.-smoothstep(.037,.314,facing)) * (1.-smoothstep(26.,65.,dist));
  vec2 wind = vec2(.116,-.064)*uTime;
  float level = log2(px*103.);
  vec2 frontFace = textureLod(uN2,vWorld.xy*.68+wind,level).rg-.5;
  vec2 sideFace = textureLod(uN2,vWorld.zy*.73-wind,level).gr-.5;
  vec2 face = mix(sideFace,frontFace,smoothstep(.23,.83,abs(eye.z)));
  slope = mix(slope,n0+n1+face*3.49,.802*grazing);
  slope += churn*(n1*.4 + n2*.75 + tiny*1.32);
  slope += vRogue.xy;
  // Painted sea: drop the fine ripple detail that reads as photographic
  // noise; keep the swell shapes so the water reads as broad soft forms.
  // In full toon daylight only the long swell remains: calm painted water.
  if (uToon > .5) slope = mix(slope, n0 * .7 + vRogue.xy, mix(.8, .96, smoothstep(.3, .8, uDay)));
  vec3 normal = normalize(vec3(slope.x,1.,slope.y));
  normal = normalize(normal+eye*(.27*grazing*max(0.,.174-dot(normal,eye))));
  float noV = sat(dot(normal,eye));
  vec3 refl = reflect(-eye, normal);
  float top = smoothstep(-2.8,4.3,vWorld.y);
  float curl = smoothstep(.34,.89,w0.b*.77 + w1.b*.53 + vChop*.3);
  float shadow = sat(.32 + .68*top - dot(n0,uLight.xz)*.49);
  float back = pow(sat(dot(-eye,normalize(uLight+vec3(0.,-.15,0.)))),5.);
  float sun = glint(refl,uLight,305.)*3.8 + glint(refl,uLight,1180.)*7.;
  float strike = glint(refl,uBolt,420.)*14.*uFlash;
  vec3 scatter = vec3(.0021,.009,.017) + vec3(.002,.018,.024)*top;
  scatter += vec3(.001,.071,.068) * (curl*(.39+.61*top)+.22*top) * (.47+1.5*back);
  scatter *= (.42+.69*shadow) * (1.+uFlash*(.72+2.15*curl));
  float fresnel = .023 + .92*fifth(1.-noV);
  vec3 mirror = reflectedSky(refl);
  float cDepth = 1e3, cWave = 0., stackR = 1., cDepthIsle = 1e3;
  vec2 stackC = vec2(0.);
  float stackD = uToon > .5 ? stackDist(vWorld.xz, stackR, stackC) : 1e5;
  // Slow noise that bends the stack's shallows and foam off the circle.
  float stackN = uToon > .5 ? texture2D(uFoam, vWorld.xz * .07 + vec2(uTime * .03, -uTime * .05)).r : .5;
  if (uToon > .5) {
    // Painterly sea: a hand-picked deep-to-teal ramp lifted on crests and
    // where light shines through thin water, reflecting the toon sky.
    vec3 deepC = mix(mix(vec3(.002,.009,.018), vec3(.03,.05,.08), uDawn), mix(vec3(.0,.07,.19), vec3(.0,.14,.33), uPalette), uDay);
    vec3 tealC = mix(mix(vec3(.004,.035,.045), vec3(.06,.1,.12), uDawn), mix(vec3(.0,.2,.36), vec3(.0,.36,.52), uPalette), uDay);
    float lift = sat(top * .65 + curl * .55 + back * .6);
    // By day the lift is laid in as flat painted bands with soft seams.
    float lb = smoothstep(.35, .9, lift) * 3.;
    float banded = (floor(lb) + smoothstep(.75, 1., fract(lb))) / 3.;
    scatter = mix(deepC, tealC, banded) * (1. + uFlash * 1.5);
    // Light glowing through thin crests: the signature stylised-sea band.
    scatter += uDay * vec3(.02,.28,.32) * smoothstep(.45, .95, top) * (.4 + .6*back);
    vec3 skyUp = mix(mix(vec3(.02,.035,.06), vec3(.16,.17,.25), uDawn), vec3(.16,.4,.72), uDay);
    // Painted water reflects a muted sky, not a mirror: keeps the body colour.
    mirror = mix(toonHorizon(refl), skyUp, smoothstep(0., .5, refl.y)) * mix(1., .4, uDay);
    // Near-to-far: looking down into the water near the boat it glows a
    // light clear turquoise; towards the horizon it deepens to blue.
    float nearV = 1. - smoothstep(15., 260., dist);
    float farV = smoothstep(250., 2200., dist);
    scatter = mix(scatter, scatter * vec3(1.05,1.12,1.08) + uDay * vec3(.0,.04,.06), nearV * uDay);
    scatter = mix(scatter, mix(scatter, mix(vec3(.0,.07,.2), vec3(.0,.1,.25), uPalette), .75), farV * uDay);
    // Shallows: distance to the nearest island's shore.
    float shore = 1e5;
    for (int i = 0; i < 4; i++) {
      vec4 isle = uIsles[i];
      if (isle.z <= 0.) continue;
      shore = min(shore, isleDist(isle, float(i), vWorld.xz));
    }
    // Break the circular shelf with slow noise so it reads as reef and sand
    // patches, not a ring; fade it gently into the deep blue.
    float reef = texture2D(uFoam, vWorld.xz * .0021).r * .6 + texture2D(uFoam, vWorld.xz * .0063).r * .4;
    float edge = shore + (reef - .5) * 40.;
    float shelf = (1. - smoothstep(0., 110., edge)) * .85;
    float lagoon = 1. - smoothstep(-10., 35., edge);
    // Light rippling over the sand: two crossing sine nets.
    vec2 cp = vWorld.xz * .35 + vec2(uTime * .6, uTime * .4);
    float caustic = pow(sat(sin(cp.x + sin(cp.y * 1.3)) * sin(cp.y + sin(cp.x * 1.1 + uTime))), 3.);
    vec3 shallowC = mix(vec3(.0,.32,.5), vec3(.05,.55,.66), lagoon) + caustic * lagoon * vec3(.2,.25,.2);
    scatter = mix(scatter, shallowC, shelf * uDay);
    // Storybook shallows, coloured by water depth over the island's seabed.
    // The seabed follows islandHeight(): it falls from the waterline at about
    // u = .92 to -4.6 m at u = 1.12, then keeps shelving away gently so the
    // ramp can reach deep blue. Colours and bands after the Tidebound sea.
    float rNear = 120.;
    float best = 1e5;
    for (int i = 0; i < 4; i++) {
      vec4 isle = uIsles[i];
      if (isle.z <= 0.) continue;
      float d = isleDist(isle, float(i), vWorld.xz);
      if (d < best) { best = d; rNear = isle.z; }
    }
    float u = .92 + max(shore, 0.) / rNear;
    cDepth = 6. * smoothstep(.85, 1.12, u) - 1.4 + max(shore - .2 * rNear, 0.) * .06;
    cDepthIsle = cDepth;
    // Sea stacks drop straight into deep water: no shallows round them, only
    // the thin foam line drawn below.
    cWave = texture2D(uFoam, vWorld.xz * .045 + vec2(uTime * .02, -uTime * .035)).r
          + texture2D(uFoam, vWorld.xz * .07 - vec2(uTime * .03, -uTime * .02)).r - 1.;
    vec3 mintC = vec3(.28,.85,.63);
    vec3 turqC = vec3(.0,.58,.58);
    vec3 blueC = vec3(.0,.11,.29);
    vec3 coastC = mix(mintC, turqC, smoothstep(.04, 1.65, cDepth + cWave * .33));
    coastC = mix(coastC, blueC, smoothstep(1.55, 7., cDepth + cWave * .95));
    coastC += cWave * .06 + caustic * .094 * exp(-.5 * cDepth);
    // Past the shelf the open-sea painting takes over again.
    float nearShore = (1. - smoothstep(6., 12., cDepth)) * uPalette * uDay;
    scatter = mix(scatter, coastC, nearShore);
    mirror *= 1. - .5 * shelf * uDay;
    mirror *= 1. - .7 * nearShore;
  }
  vec3 water = mix(scatter,mirror,fresnel) + whiteFlash*(sun+strike)*(.09+fresnel);
  // Toon day: no noisy self-shadowing of the ripples, only the ship's shade.
  float shade = mix(.49 + .58*shadow, .97, uToon);
  water *= shade*(.55+.45*vLight)*(1.-.78*shipShadow);
  // Toon: the tug casts a soft shadow on the water away from the sun (or
  // moon), so it sits in the sea instead of on it. An ellipse the size of
  // the hull, shifted along the light by the height of the cabin.
  if (uToon > .5) {
    // Contact first: the shadow starts right under the hull and stretches
    // away from the light, never floats off on its own. The stretch is
    // capped (a low moon would throw it metres away) and it is a soft,
    // faint shadow by moonlight.
    vec2 away = uLight.xz / max(uLight.y, .2);
    away *= min(1., 1.4 / max(length(away), 1e-3));
    float drop = 0.;
    for (int i = 0; i < 4; i++) {
      vec2 q = hullSpace(vWorld.xz + away * (float(i) / 3.));
      drop = max(drop, 1. - smoothstep(.8, 1.1, length(q / vec2(2.35, 5.4))));
    }
    water *= 1. - drop * mix(.16, .4, smoothstep(.05, .5, uDay));
  }

  // The breakup mask advects with the choppy displacement. Fine foam decays
  // faster than the long windrows left behind the large breaking fronts.
  vec2 foamUV = mix(vWater.xy,vWater.zw,.35) + n1*.174 + n2*.043 + vec2(.34,-.79)*uTime;
  vec2 streak = vec2(.87*foamUV.x+.49*foamUV.y, -.49*foamUV.x+.87*foamUV.y);
  float lace = texture2D(uFoam,streak*vec2(.046,.082)).r;
  float detail = texture2D(uFoam,vSmall.yx*.182 + n2*.063 + vec2(-.2,.08)*uTime).r;
  float spume = texture2D(uFoam,foamUV.yx*.043 - n0*.084).r;
  float network = sat(lace*1.02 + detail*.28 + spume*.19);
  float crowded = w0.b*.98+w1.b*.84+w2.b*.37+.077*detail;
  float cap = smoothstep(.914,1.12,crowded);
  float crest = smoothstep(.38,.74,w0.b) * smoothstep(.42,.86,top);
  float froth = crest * smoothstep(.05,.64,lace+.22*detail) * (.35+.65*fresnel);
  float remnant = w0.a*.78 + w1.a*.78 + w2.a*.43;
  float foam = sat((remnant + cap*.43 - .068)*(.021+1.47*network) +
                     cap*(.36+.42*detail+.3*spume) + .072*sat(spume*2.-.35)*network + froth*.76);
  float stream = texture2D(uFoam,vec2(foamUV.x*.124,foamUV.y*.064)+n0*.072).r;
  float wash = sat(churn * (.19 + 1.24*stream + .48*network) + wake.b * (.24 + detail*.91));
  // Sheltered water behind an island keeps only a trace of the open-sea foam.
  foam *= .12 + .88*vCalm;
  // Fair weather: only crisp crest caps and wake, no grey lace everywhere.
  if (uToon > .5) foam = mix(foam, smoothstep(mix(.45, .36, uPalette), mix(.7, .52, uPalette), foam), uDay);
  // Kept apart for the toon look, where each kind of foam has its own weight.
  float crestF = foam, surfF = 0., coastD = 1e5;
  foam = max(foam,wash);
  if (uToon > .5) {
    // A soft white surf line where the water meets the sand.
    float coast = 1e5;
    for (int i = 0; i < 4; i++) {
      vec4 isle = uIsles[i];
      if (isle.z <= 0.) continue;
      coast = min(coast, isleDist(isle, float(i), vWorld.xz));
    }
    coast = min(coast, stackD);
    float surfLine = exp(-sq((coast - 4. - 2.5 * sin(uTime * .8 + vWorld.x * .05)) * .25));
    surfF = surfLine * uDay;
    coastD = coast;
    foam = max(foam, surfLine * .8 * uDay * (1. - uPalette));
  }
  float wall = smoothstep(5.,58.,vRogue.z) * (1.-smoothstep(8.,93.,vRogue.w));
  if (wall > .0001) {
    vec2 sideAxis = vec2(-uWave.w,uWave.z);
    float s = dot(vWorld.xz-uWave.xy,sideAxis);
    // Falling ropes of foam shear across the wall. Stretch in metres of
    // height so the streaks retain their length on a nearly vertical face.
    vec2 faceUV = vec2(s, vWorld.y + uTime*8.3);
    vec2 warped = faceUV + n0*1.9 + n1*.56 + vec2(1.,4.)*sin(faceUV.y*.12+s*.17);
    float streamers = texture2D(uFoam, warped * vec2(.023,.0074)).r;
    float spray = texture2D(uFoam, warped*vec2(.085,.021)+uTime*vec2(.021,.047)).r;
    float falls = texture2D(uFoam, faceUV*vec2(.007,.0025)+.27).r;
    float lip = 1.-smoothstep(1.,32.,abs(vRogue.w)+7.*n0.x-14.*falls);
    float band = smoothstep(.04,.85,falls+.42*streamers);
    float froth = smoothstep(.21,.9,streamers*.79+spray*.46+falls*.41+lip*.68);
    float crown = smoothstep(61.,123.,vRogue.z);
    vec3 depths = vec3(.001,.008,.017) + vec3(.003,.052,.066)*band;
    depths += vec3(.005,.133,.143)*crown * (.22+band+.26*spray+.37*lip);
    water = mix(water,water*.20 + depths*(1.+uFlash*.83)*(.59+.58*shadow),wall);
    foam = mix(foam,max(wash,foam*.31+froth*(.19+lip*.57+.34*crown)),wall);
  }
  float diffuse = sat(dot(normal,uLight)*.58+.5);
  float aeration = (.55+.47*detail+.31*lace+.34*w2.b+.15*cap);
  vec3 bubbles = vec3(.386,.521,.69) * (.12+.374*shadow+.34*diffuse) * aeration;
  bubbles *= (.61+.39*vLight);
  bubbles += whiteFlash * uFlash * (.176+diffuse*.48);
  // Toon day: foam is white paint lit by the weather: bright white in sun,
  // soft grey under overcast, warm when the sun is low.
  // Never pure white (that is kept for the sun, glints and cloud tops): an
  // off-white with a sky-cyan cast on the lit side, a pale turquoise-grey on
  // the side turned from the sun.
  vec3 sunWhite = mix(sunTint() * .62, vec3(.74,.85,.9), smoothstep(.1, .35, uSunDir.y));
  vec3 foamShade = vec3(.4,.6,.68);
  float foamLit = smoothstep(.15, .6, dot(normal, uSunDir) * .5 + .5);
  vec3 paint = mix(foamShade, sunWhite, foamLit);
  paint = mix(vec3(.6,.66,.74), paint, .35 + .65 * uClear) * (.4 + .65 * uDay);
  bubbles = mix(bubbles, paint, dayK());
  bubbles *= 1.-.46*shipShadow;
  float clear = 0.;
  if (any(greaterThan(uEncounter.xyz,vec3(0.)))) {
    // The live wave normal perturbs transmission, leaving the hull, rain,
    // wake and reflected highlights on this side of the interface.
    vec2 tilt = longSlope + .19*n2 + .075*rain;
    vec2 shift = (mat3(viewMatrix)*vec3(tilt.x,0.,tilt.y)).xy*vec2(uSize.y/uSize.x,1.);
    vec2 screen = gl_FragCoord.xy/uSize;
    vec2 uv = screen+shift*.014;
    float mipBias = uEncounter.w;
    float waterColumn = 1.-smoothstep(3.,22.,abs(vWorld.y));
    float transmission = waterColumn*(1.-.68*fresnel)*smoothstep(.002,.23,eye.y);
    float shafts = .37+.45*vLight+.21*detail+.16*top;
    if (uEncounter.z > 0.) {
      vec2 ray = screen+shift*.0071;
      vec4 deep = textureLod(uRuins,ray,max(0.,mipBias+.87));
      vec4 soft = textureLod(uRuins,ray,max(0.,mipBias+2.75));
      vec4 halo = textureLod(uRuins,ray,max(0.,mipBias+5.05));
      clear = uEncounter.z*waterColumn*(1.-.54*fresnel)*smoothstep(.009,.26,eye.y)*soft.a;
      vec3 ruins = (.84*deep.rgb+.19*soft.rgb+.125*halo.rgb)*(.74+.37*shafts);
      water = mix(water,ruins,.912*clear);
      foam *= 1.-clear*.815*(1.-.83*wash);
    }
    if (uEncounter.x > 0.) {
      vec4 body = textureLod(uWhale,uv,max(0.,mipBias+1.56));
      vec4 soft = textureLod(uWhale,uv,max(0.,mipBias+3.44));
      vec4 halo = textureLod(uWhale,uv,max(0.,mipBias+5.74));
      vec4 wide = textureLod(uWhale,uv,max(0.,mipBias+7.19));
      float through=uEncounter.x*transmission;
      float silhouette = .73*body.a+.27*soft.a;
      vec3 glow = .18*soft.rgb+.43*halo.rgb+.35*wide.rgb;
      water *= 1.-through*(.28+.57*clear)*silhouette;
      water += through*(.045*body.rgb+.071*glow)*shafts*vec3(.85,.83,1.);
      foam *= 1.-.14*through*max(silhouette,halo.a);
    }
    if (uEncounter.y > 0.) {
      vec3 bells = textureLod(uJellies,uv,max(0.,mipBias+.55)).rgb;
      vec3 soft = textureLod(uJellies,uv,max(0.,mipBias+2.43)).rgb;
      vec3 halo = textureLod(uJellies,uv,max(0.,mipBias+4.73)).rgb;
      vec3 wide = textureLod(uJellies,uv,max(0.,mipBias+6.18)).rgb;
      water += uEncounter.y*transmission*(.167*bells+.063*soft+.42*halo+.16*wide)*shafts;
    }
  }
  // Toon day: thin foam lets the water colour through at its edges.
  // Toon: foam is a translucent veil over the water, opaque only where thick.
  // The night and storm keep the full painted foam; the relative toon foam
  // takes over as the day comes up.
  vec3 nightFoam = mix(water,bubbles,foam*.93);
  if (uToon > .5) {
    // Toon foam is set relative to the scene, not as a fixed white: the water
    // lifted towards the horizon sky, lighter on the side facing the sun.
    // So it is always a step brighter than the water beneath it, and it
    // follows day, sunset, night and rain without its own colour.
    vec3 skyRef = toonHorizon(normalize(vec3(-eye.x, 0., -eye.z) + 1e-4));
    // Near white in clear sun, pulled to the sky colour as the light falls.
    vec3 white = toonFoamColor() * (.75 + .25 * foamLit);
    vec3 lifted = mix(water, mix(skyRef, white, .35 + .45 * uClear), uFoamLift);
    lifted *= 1. - .46 * shipShadow;
    // Each kind of foam has its own opacity; rogue walls count as crest.
    crestF = max(crestF, wall * foam);
    float body = crestF * uFoamCrest;
    // Drawn foam: thin crisp strokes of lace with water showing between
    // them, filling in solid only at the densest heart of a cap.
    float strands = smoothstep(.5, .56, lace * .75 + detail * .45 + body * .35);
    float cover = sat(body * 1.6) * mix(strands, 1., smoothstep(.75, 1., body));
    float wobble = (n1.x + n2.y) * .45;
    // Shore: one soft band of foam at a time rolls in towards the sand and
    // dissolves into the foam texture as it arrives, then the next comes.
    // A thin lap stays at the waterline.
    float sAlong = detail * .6 + lace * .4;
    float sRoll = fract(uTime * .09 + sAlong * .25);
    float sFront = mix(20., 1., sRoll);
    float sWave = exp(-sq((coastD - sFront) * (.22 + .25 * sRoll)));
    float sDis = smoothstep(sRoll * .9 - .05, sRoll * .9 + .1, sAlong);
    float sLap = exp(-sq((coastD - .8) * .7)) * smoothstep(.25, .5, sAlong);
    float surfDay = max(sWave * sDis * smoothstep(0., .12, sRoll), sLap * .8);
    cover = max(cover, surfDay * smoothstep(-2., 0., coastD) * uFoamSurf * 1.3 * (1. - uPalette));
    // Storybook shore foam, by depth (after the Tidebound sea): one crisp
    // line at the waterline, thin bands rolling in over the shallows, and
    // nothing else, so the coast reads as drawn lines only.
    float sb = .5 + .5 * smoothstep(.3, .55, detail * .6 + lace * .5);
    float shoreFoam = 1. - smoothstep(.05, .45, cDepthIsle + .17 * cWave);
    shoreFoam += smoothstep(.7, .9, sin(4. * cDepthIsle - uTime * 1.6 + cWave * 1.2)) * sb * exp(-cDepthIsle * .45);
    // Sea stacks: no contour bands, one ragged collar of white water at the
    // foot, thick where the swell breaks on the weather face, thin in its
    // lee, breathing with the waves. The swell runs along (-.355, .935).
    float face = .5 + .5 * dot(normalize(vWorld.xz - stackC + 1e-4), -vec2(-.355, .935));
    // A thin broken line hugging the rock, a little wider on the weather
    // face, half transparent: a line drawn round it, not a patch of white.
    float width = mix(.5, 1.6, face) * (1. + .3 * sin(uTime * 1.3 + face * 3.));
    float line = 1. - smoothstep(width * .4, width, abs(stackD - .2));
    float gaps = smoothstep(.4, .6, stackN + .25 * face + .15 * detail);
    float collar = line * gaps * .65;
    shoreFoam = max(shoreFoam, collar);
    shoreFoam = sat(shoreFoam) * uDay * uPalette;
    // The open-sea foam fades out over the shelf.
    float openKeep = mix(1., smoothstep(4., 7., cDepth), uPalette * uDay);
    // Open water: hand-drawn wave lines riding the crests. The sheet is laid
    // in the displaced wave coordinates, so the lines bend and bunch with the
    // swell, turned to lie along the crests (across the swell). They appear
    // only where the wave is cresting and dissolve from their edges as the
    // crest relaxes.
    // The swell travels along (-.355, .935) (see directional() in
    // spectrum.ts); its crests run across that.
    vec2 swellDir = vec2(-.355, .935);
    vec2 wq = vec2(dot(vWater.xy, vec2(swellDir.y, -swellDir.x)), dot(vWater.xy, swellDir));
    // Stretched along the crests in a sea; unstretched (short, curly) when calm.
    vec2 lineScale = mix(vec2(.028, .05), vec2(.05, .05), uFair) / uLineSize;
    float sheet = texture2D(uLines, wq * lineScale).a;
    float sheet2 = texture2D(uLines, wq * lineScale * .68 + vec2(.37, .61)).a;
    // Calm water still reads as drawn: fewer, thinner lines on the tops of
    // the gentle swell, there to describe the water's shape rather than
    // foam. As the wind rises they thicken and join the breaking crests.
    float lines = mix(max(sheet, sheet2 * .85), sheet, uFair * .7);
    // Far off the sheet is minified into a blur and the lines would vanish:
    // draw them at a larger scale there and relax the cut, so they thin and
    // thin out towards the horizon instead of stopping.
    float farK = smoothstep(120., 600., dist);
    float farSheet = texture2D(uLines, wq * lineScale * .32 + vec2(.21, .43)).a;
    lines = mix(lines, max(lines, farSheet * .8), farK);
    // On a flat sea the swell tops are too low to pick them out, so calm
    // lines are scattered by slow, drifting patches instead.
    float patches = texture2D(uFoam, vWorld.xz * .0045 + vec2(uTime * .004, -uTime * .003)).r;
    float calmTops = max(smoothstep(.42, .85, top), smoothstep(.45, .7, patches)) * uFair * uLineCalm;
    float crestMask = max(smoothstep(.15, .7, curl * .8 + top * .45), calmTops);
    float relax = farK * .06;
    float crestLines = smoothstep(1.02 - crestMask - relax, 1.12 - crestMask - relax, lines);
    crestLines *= 1. - smoothstep(uLineReach * .5, uLineReach, dist);
    // Keep the water round the boat clear so the lines never crowd the
    // hull, its wake and its own foam; they read further out.
    float boatD = length(vWorld.xz - uHull.xz);
    crestLines *= smoothstep(uLineClear * .4, uLineClear, boatD);
    cover = max(cover, crestLines * uFoamCrest * 1.5);
    // Full drawn style once there is real daylight; the night foam only
    // returns through dusk.
    cover = max(cover * openKeep, shoreFoam);
    water = mix(water, lifted, cover);
  } else {
    water = nightFoam;
  }
  // Moving bronze highlights from deck floods, wash lights and lit windows.
  // The toy tug carries none of the steel boat's floods and stern lamps.
  if (dist < 106. && uToon < .5) {
    float glow = lamp(uDeckL - vWorld,normal,eye) + lamp(uDeckR - vWorld,normal,eye);
    glow += .58 * lamp(uStern - vWorld,normal,eye) + .29 * lamp(uCabin - vWorld,normal,eye);
    float d = length(vWorld - uStern);
    float near = exp(-d*1.17);
    water += incandescent * (glow*(.87-.78*foam) + near*(.07+foam*.62));
    float beam = searchlight(vWorld);
    if (beam>.0005) {
      vec3 ray = normalize(uSearch-vWorld);
      float spot = pow(sat(dot(normal,normalize(eye+ray))),158.);
      water += searchColor * beam * (.047+.39*foam+(.101+foam*.86)*sat(dot(normal,ray))+spot*2.78);
    }
  }
  float haze = 1.-.57*wall-.59*clear;
  gl_FragColor = vec4(air(water,-eye,dist*haze),1.);
}
