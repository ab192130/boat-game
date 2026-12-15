varying vec3 vRay;
// ---- Volumetric clouds (Nubis-style) -----------------------------------
// After Schneider, "Real-time volumetric cloudscapes" (Guerrilla). Shape
// from a tileable Perlin-Worley 3D texture, coverage remapped by a height
// profile so tops round off and narrow, edges eroded by Worley detail.
// Lit with Beer-powder, a two-lobe Henyey-Greenstein phase and a cheap
// multiple-scattering approximation, then graded into the palette.
uniform highp sampler3D uCloudShape;
uniform highp sampler3D uCloudDetail;
uniform sampler2D uWeather;
float remap(float v, float l0, float h0, float l1, float h1) {
  return l1 + (v - l0) / (h0 - l0) * (h1 - l1);
}
// Storm cloud sits low and deep; fair-weather cumulus higher and apart.
float cloudBase() { return mix(380., 900., uClear); }
float cloudTop() { return mix(2400., 1900., uClear); }
// Fraction of the sky left clear (the weather map is equalised).
// Coverage threshold on the weather map. Curved so the Clouds setting reads
// evenly: 0 is a truly empty sky, ~0.15 a few small fair-weather clouds,
// ~0.5 about half cover, 1 a full overcast.
float clearSky() { return mix(.18, 1.02, pow(uClear, 1.6)); }
float heightProfile(float h) {
  // Cumulus: quick rise from a flat base, long rounded fall to the top.
  float cumulus = smoothstep(0., .12, h) * (1. - smoothstep(.3, 1., h));
  float stratus = smoothstep(0., .1, h) * (1. - smoothstep(.2, .55, h));
  return mix(stratus, cumulus, mix(.55, 1., uClear));
}
// Clouds sit 1-2 km up, so real wind speeds barely move them on screen; a
// stylised storm sky has them visibly racing. Calm days drift slowly.
vec3 cloudWind() {
  float storm = 1. - uFair;
  float speed = mix(13., 170., storm * storm);
  // Drift with the swell, which travels along (-.355, .935) (directional()
  // in spectrum.ts). Sampling at p + offset moves the pattern by -offset.
  return vec3(.355, 0., -.935) * uTime * speed;
}
float cloudDensity(vec3 p, bool detail) {
  float h = (p.y - cloudBase()) / (cloudTop() - cloudBase());
  if (h <= 0. || h >= 1.) return 0.;
  vec3 q = p + cloudWind();
  // Weather map: where clouds may form at all.
  float weather = texture(uWeather, q.xz * mix(.00024, .00011, uClear)).r;
  float coverage = smoothstep(clearSky(), clearSky() + .22, weather);
  if (coverage <= 0.) return 0.;
  // Denser weather grows taller towers, so tops never share one flat cut.
  // Per-cloud variety: a second, offset weather sample decides each cloud's
  // type (flat puff vs towering cumulus) and its billow scale.
  float kind = texture(uWeather, q.xz * mix(.00024, .00011, uClear) * .37 + .5).r;
  // Each cloud takes one of four preset thicknesses: thin wisp, flat puff,
  // medium cumulus, tall tower (rare).
  float tier = floor(kind * 3.999);
  float preset = tier < 1. ? .2 : tier < 2. ? .35 : tier < 3. ? .55 : .85;
  float tall = mix(.3, 1., smoothstep(clearSky(), 1., weather)) * mix(mix(.45, 1.1, kind), preset, uClear);
  float hn = h / tall;
  if (hn >= 1.) return 0.;
  vec4 n = texture(uCloudShape, q * mix(.0008, .0004, kind));
  float fbm = n.g * .625 + n.b * .25 + n.a * .125;
  float base = remap(n.r, fbm - 1., 1., 0., 1.);
  base *= heightProfile(hn);
  float c = sat(remap(base, 1. - coverage * .85, 1., 0., 1.)) * coverage;
  if (detail && c > 0.) {
    float hf = texture(uCloudDetail, q * .0016 + vec3(0., uTime * .004, 0.)).r;
    // Wispy at the base, billowy towards the top.
    hf = mix(hf, 1. - hf, sat(hn * 6.));
    c = sat(remap(c, hf * .45, 1., 0., 1.));
  }
  return c;
}
float hg(float c, float g) { return (1. - g * g) / pow(1. + g * g - 2. * g * c, 1.5) * .0795775; }
vec4 volumetricClouds(vec3 d, vec3 sun) {
  if (d.y < .012) return vec4(0.);
  vec3 origin = vec3(cameraPosition.x, 0., cameraPosition.z);
  // Resolve the first cloud a ray meets: cap the march inside the layer.
  float t0 = cloudBase() / d.y, t1 = min(cloudTop() / d.y, t0 + mix(3200., 2800., uClear));
  if (t0 > 20000.) return vec4(0.);
  const int STEPS = 64;
  float dt = (t1 - t0) / float(STEPS);
  float t = t0 + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  float cosA = dot(d, sun);
  float phase = mix(hg(cosA, .6), hg(cosA, -.25), .45);
  // Silver lining: a tight forward lobe. Looking towards the sun, light
  // that crossed only the thin rim of a cloud blazes along its edge.
  float silver = hg(cosA, .92) * .1;
  vec3 sunCol = mix(mix(vec3(.16,.2,.28), vec3(1.,.6,.42), uDawn), vec3(1.,.95,.86), uDay) * mix(2.5, 6., uDay);
  // Low sun: clouds catch orange and pink light, warmest on their sunlit side.
  sunCol = mix(sunCol, vec3(1.,.42,.18) * 5., twilight());
  vec3 ambTop = mix(mix(vec3(.035,.05,.08), vec3(.2,.19,.26), uDawn), vec3(.42,.6,.95), uDay);
  vec3 ambLow = mix(mix(vec3(.008,.012,.02), vec3(.07,.065,.09), uDawn), vec3(.2,.3,.56), uDay);
  ambLow += twilight() * vec3(.22,.08,.12);
  float trans = 1.;
  vec3 light = vec3(0.);
  float misses = 0.;
  for (int i = 0; i < STEPS; i++) {
    vec3 p = origin + d * t;
    float den = cloudDensity(p, true);
    if (den > .002) {
      float od = 0.;
      for (int j = 1; j <= 5; j++) od += cloudDensity(p + sun * float(j * j) * 40., j < 3);
      od *= 40.;
      // Multiple scattering: a few octaves of weaker extinction and phase.
      vec3 s = vec3(0.);
      float a = 1., b = 1., c = 1.;
      for (int k = 0; k < 3; k++) {
        s += a * exp(-od * .02 * b) * mix(phase, .08, 1. - c);
        a *= .5; b *= .4; c *= .5;
      }
      float powder = 1. - exp(-den * 2. * dt * .02);
      float h = (p.y - cloudBase()) / (cloudTop() - cloudBase());
      // Flat dark bases, bright tops.
      vec3 amb = mix(ambLow * .7, ambTop, smoothstep(0., .7, h));
      vec3 c3 = sunCol * s * mix(.5, 1., powder) + amb;
      // Only where the cloud is thin (its rim), never across its body.
      c3 += sunCol * silver * exp(-od * .12) * (1. - powder) * (1. - powder);
      float ext = 1. - exp(-den * dt * mix(.08, .16, uClear));
      light += trans * ext * c3;
      trans *= 1. - ext;
      if (trans < .02) break;
    }
    t += dt;
  }
  float fade = exp(-t0 * .00007);
  return vec4(light * fade, (1. - trans) * fade);
}
vec3 toonSky(vec3 d, float h, float source, float core) {
  float storm = 1. - uFair;
  vec3 hor = toonHorizon(d);
  vec3 top = mix(mix(vec3(.02,.035,.06), vec3(.16,.17,.25), uDawn), vec3(.01,.12,.5), uDay);
  // Twilight zenith: violet over the warm horizon band.
  top = mix(top, vec3(.14,.09,.3), twilight() * .7);
  // Long, clearly visible gradient from horizon glow to deep zenith blue.
  // By day the blue deepens quickly above a thin bright horizon band.
  vec3 sky = mix(hor, top, pow(smoothstep(mix(-.02, -.01, uDay), mix(.75, .32, uDay), h), mix(.8, .5, uDay)));
  sky += uDay * vec3(.1,.1,.07) * exp(-max(h, 0.) * 110.);
  // The sun stays where the day's shadows say it is; only its strength
  // follows the daylight, and it is gone in the overcast of the storm.
  vec3 sun = daySunDir();
  float s = max(0., dot(d, sun));
  // The sun shows in clear weather, from the moment it clears the horizon.
  float shine = uToon * smoothstep(.35, .9, uClear) * smoothstep(-.03, .01, sun.y);
  float low = 1. - smoothstep(.02, .3, sun.y);
  // Wide glow: atmosphere around the sun, also seen through thin cloud.
  sky += shine * mix(vec3(1.,.82,.55), vec3(1.,.45,.2), low) * (pow(s, 32.) * .22 + pow(s, 6.) * .07);
  vec4 cl = volumetricClouds(d, sun);
  vec3 col = sky * (1. - cl.a) + cl.rgb;
  // Disc and tight halo sit behind the clouds: even a thin cloud edge hides
  // the bright core (it is far brighter than anything in front of it).
  float disc = smoothstep(.99935, .99965, s);
  float sunCore = disc * 3. + pow(s, 260.) * .9;
  col += shine * mix(vec3(1.,.94,.78), vec3(1.,.55,.28), low) * sunCore * pow(1. - cl.a, 6.);
  // The moon: a pale disc with soft grey seas on it and a cool halo, behind
  // the clouds like the sun, shown from dusk to dawn in clear weather.
  vec3 moonD = uMoonDir;
  float mc = max(0., dot(d, moonD));
  float moonUp = uToon * (1. - smoothstep(.15, .5, uDay)) * smoothstep(.2, .7, uClear) * smoothstep(-.03, .02, moonD.y);
  vec3 mr = normalize(cross(moonD, vec3(0., 1., 0.)));
  vec3 mu = cross(mr, moonD);
  vec2 muv = vec2(dot(d, mr), dot(d, mu)) / .045;
  float mDisc = (1. - smoothstep(.93, 1., length(muv))) * step(0., mc);
  float maria = texture(uWeather, muv * .18 + .3).r;
  vec3 moonCol = mix(vec3(.95,.96,.9), vec3(.68,.72,.76), smoothstep(.45, .75, maria));
  col += moonUp * (moonCol * 1.25 * mDisc * pow(1. - cl.a, 4.)
       + vec3(.45,.55,.75) * (pow(mc, 900.) * .35 + pow(mc, 60.) * .06) * (1. - .6 * cl.a));
  col = mix(col, vec3(.55,.6,.72), storm * uFlash * (.15 + source * .6) * (.3 + .7 * cl.a));
  col += vec3(.9,.95,1.) * core * uFlash * storm;
  return mix(hor, col, smoothstep(-.03, .05, d.y));
}
void main() {
  vec3 d = normalize(vRay);
  float h = max(0.,d.y);
  float a = atan(d.x, -d.z);
  // Blend the overscan at the back of the sky dome. Its azimuth remains
  // fixed to the world when the boat turns.
  float b = a+.18;
  float u = fract(.737 + b * .15915494 + .146*sin(b) + .044*sin(2.*b));
  float lift = min(.95,2.38*h/(1.+1.28*h));
  vec2 p = vec2(u * .93 + .07, .022 + lift);
  vec2 gust = vec2(sin(a*6. + lift*4. + uTime*.071), sin(12.*lift + a*3. + uTime*.089));
  p += gust * vec2(.0027,.0061) + vec2(.017*sin(uTime*.1), .006*cos(uTime*.05));
  vec3 clouds = texture2D(uSky, p).rgb;
  if (u > .928) {
    clouds = mix(clouds, texture2D(uSky, p-vec2(.93,0.)).rgb, smoothstep(.928,1.,u));
  }
  // A lower, wind-driven scud layer fills the lee side of the storm.
  // Project from world directions so it takes on parallax as the lens pans.
  vec2 scudUV = vec2(.48,.53)+.237*vec2(d.x,d.z)+.058*vec2(sin(uTime*.11),cos(uTime*.118));
  scudUV.y += .195*sin(7.2*h+.32*d.z);
  vec3 scud = texture2D(uSky,scudUV).rgb;
  float lee = smoothstep(-.68,.54,d.z);
  clouds = mix(clouds,scud*.82,(.12+.39*lee)*smoothstep(.035,.159,h));
  float y = dot(clouds, vec3(.26,.55,.19));
  vec3 base = mix(clouds, vec3(y), .68) * vec3(.67,.824,1.00);
  vec3 color = base*base*(.32 + y*y*.93) + vec3(.0014,.0031,.0063);
  float opening = glint(d,uLight,28.);
  color += (.001+.045*opening)*vec3(.63,.77,1.);
  // The opposite horizon has no direct skylight. Expose the lower cloud
  // banks separately and let wind shear their rain curtains into the mist.
  float away = 1.-smoothstep(.16,.88,dot(d,uLight));
  vec2 bankUV = vec2(.547+.19*d.x-.227*d.z,.104+lift);
  bankUV += .047*vec2(sin(.074*uTime+a*2.+lift*5.),sin(a*6.+uTime*.052));
  float cloud = texture2D(uSky,bankUV).g;
  float billow = smoothstep(.088,.463,cloud*.79+scud.b*.21);
  float curtain = texture2D(uSky,vec2(.51+.37*sin(a+.59+.009*uTime)+.12*h,.042+.212*lift)).g;
  float downpour = smoothstep(.078,.252,curtain)*exp(-34.*sq(h-.06));
  color += vec3(.028,.042,.067)*away*billow*(.69+.31*scud.b);
  color += vec3(.01,.017,.022)*downpour*(.36+.64*away);
  float source = glint(d,uBolt,34.);
  float core = glint(d,uBolt,992.);
  color += whiteFlash * uFlash * ((.024+source*.43) * (.108+1.06*y) + .71*core);
  // A thin band of light low in the east grows from early in the night.
  color += vec3(.07,.05,.035) * sqrt(uDawn) * sat(d.x) * exp(-h * 7.);
  // Grey first light behind the storm, warmest low in the east.
  color = mix(color, color * 2.2 + vec3(.11,.105,.11) * (1.-.6*h) + vec3(.06,.03,.01) * sat(d.x) * (1.-h), uDawn);
  color = mix(mist(d), color, smoothstep(-.042,.111+.036*away,d.y+.019*(downpour-.5)));
  if (uToon > .5) color = toonSky(d, h, source, core);
  gl_FragColor = vec4(color+beamMist(d,1600.),1.);
}
