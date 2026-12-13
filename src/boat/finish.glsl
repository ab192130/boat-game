uniform sampler2D uSteel;
varying vec3 vTint, vFinish, vNormal, vWorld, vLocal, vAxis;

// Microfacet lobe with Schlick Fresnel, Trowbridge-Reitz distribution and
// correlated visibility, evaluated for the sky break and individual floods.
vec3 coat(vec3 n, vec3 v, vec3 l, vec3 base, vec3 f0, float rough) {
  vec3 h = normalize(l+v);
  float nl = sat(dot(n,l));
  float nv = max(.02,dot(v,n));
  float nh = sat(dot(n,h));
  float a2 = sq(rough*rough);
  float D = a2 / (3.14159 * sq((nh*a2-nh)*nh+1.0) + .000002);
  float gv = nl*sqrt(nv*nv*(1.-a2)+a2);
  float gl = nv*sqrt(nl*nl*(1.-a2)+a2);
  vec3 F = mix(f0,vec3(1.),fifth(1.-sat(dot(h,l))));
  vec3 spec = F*(.5*D)/(gv+gl+.0001);
  return (base * .66 + spec / (1. + spec*.46)) * nl;
}
vec3 flood(vec3 src, vec3 n, vec3 eye, vec3 base, vec3 f0, float r) {
  vec3 delta = src - vWorld;
  vec3 dir = normalize(delta);
  float spot = .17 + .83*smoothstep(-.55,.6,dir.y);
  return incandescent * (8.8*spot / (.73+dot(delta,delta))) *
    coat(n,eye,dir,base,f0,r);
}
// Water in shallow patches stretches each reflected light vertically. The
// horizontal component stays much narrower than the vertical lobe.
float wetPath(vec3 ray,vec3 source) {
  vec2 delta = ray.xz-source.xz;
  float fresnel = sat(.61+.47*(1.-source.y));
  return exp(-8.7*dot(delta,delta)-2.05*sq(ray.y-source.y))*fresnel;
}
void main() {
  vec3 axis = abs(normalize(vAxis));
  vec2 uv = axis.x>axis.z ? vLocal.zy : vLocal.xy;
  if (axis.y>.67) uv = vLocal.xz;
  float patina = texture2D(uSteel,uv*.355).r;
  float bead = texture2D(uSteel,uv*1.33).r;
  float weathering = sat((.69-patina)*6. + (.64-bead)*1.6);
  float drips = texture2D(uSteel, uv*vec2(.68,.272)).r;
  float run = smoothstep(.51,.74,drips);
  float streak = texture2D(uSteel,uv*vec2(1.131,.124)).r;
  float chips = smoothstep(.678,.729,patina - .37*(drips-.65));
  float rust = (1.-smoothstep(.575,.631,streak))*(1.-axis.y);
  float paint = (1.-smoothstep(.34,.64,vFinish.y))*(1.-axis.y);
  float plate = step(.86,axis.y)*smoothstep(.94,1.21,vLocal.y)*(1.-smoothstep(1.62,2.3,vLocal.y));
  float pool = texture2D(uSteel,uv*vec2(.113,.14)+.273).r;
  float pooled = smoothstep(.614,.673,pool*.46+patina*.54+.31*(bead-.64))*plate;
  float rough = clamp(vFinish.x*.77 + weathering*.2 + (bead-.62)*.43, .145,.91);
  rough = mix(rough,.19,pooled);
  float metal = vFinish.y;
  float lit = vFinish.z;
  vec3 n = normalize(vNormal);
  vec3 view = normalize(cameraPosition-vWorld);
  // Convert screen derivatives of the wet paint to a surface gradient.
  vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
  vec3 r1 = cross(dy,n), r2 = cross(n,dx);
  float det = dot(dx,r1);
  float relief = .036*patina + .012*bead + plate*(.139*drips+.172*pool);
  vec3 perturb = (dFdx(relief)*r1 + dFdy(relief)*r2) / max(.0000001,abs(det));
  n = normalize(n - sign(det)*clamp(perturb,vec3(-.19),vec3(.19)));
  float edge = fifth(1.-sat(dot(n,view)));
  vec3 base = vTint * (.39 + patina*1.12)*(.71+.31*run)*(1.-weathering*.75);
  base += vec3(.093,.051,.022)*smoothstep(.58,1.,weathering)*(.38+.45*metal);
  base *= 1.-.55*pooled;
  base = mix(base,vec3(.245,.237,.183)*(.51+patina),.64*paint*chips);
  base = mix(base,vec3(.126,.041,.012),paint*rust*.712);
  base += vec3(.11,.157,.182)*smoothstep(.658,.713,drips)*paint;
  vec3 f0 = mix(vec3(.045),base*.77,metal) + .054*pooled;
  vec3 diff = base*(1.-metal*.76);
  vec3 reflectRay = reflect(-view,n);
  vec3 env = vec3(.014,.024,.043) + smoothstep(-.23,.55,reflectRay.y) * vec3(.118,.167,.216);
  env += vec3(.071,.138,.204)*exp(-16.*sq(reflectRay.y-.09))*(.55+metal);
  env += glint(reflectRay,uLight,10.)*vec3(.44,.54,.68);
  float ambient = .2+.8*sat(n.y*.52+.52);
  ambient *= mix(.28,1.,smoothstep(-.46,.98,vLocal.y));
  // Recesses beneath the cabin eaves and the deckhouse/cockpit junction.
  vec3 wall = abs(vLocal-vec3(0.,2.5,-.71))-vec3(1.51,1.02,2.607);
  float foot = length(max(wall.xz,vec2(0.)));
  float ao = 1.-.64*exp(-foot*5.2 - 3.8*abs(vLocal.y-1.51));
  ao *= 1.-.69*exp(-foot*9.-9.*abs(vLocal.y-3.778));
  vec3 samplePos = vLocal+.019 * normalize(vAxis);
  float skylight = shadowMap(skyDepth,skyMatrix,samplePos,.00042,.00118);
  vec3 color = diff*vec3(.272,.361,.494)*ambient*(.55+.45*skylight);
  color += env*mix(f0,vec3(.91),edge)*(1.-rough*.44)*(.31+.69*skylight);
  color += vec3(.84,1.,1.33)*coat(n,view,uLight,diff,f0,max(rough,.33))*.75*skylight;
  color += uFlash * whiteFlash * (diff*ambient*.65 +
    1.95*coat(n,view,uBolt,diff,f0,max(rough,.25)) + env*.28);
  float aft = smoothstep(-1.93,1.88,vLocal.z);
  if (aft>.0) {
    float port=shadowMap(portDepth,portMatrix,samplePos,.00077,.0021);
    float starboard=shadowMap(stbdDepth,stbdMatrix,samplePos,.00077,.0021);
    vec3 left=flood(uDeckL,n,view,diff,f0,rough);
    vec3 right=flood(uDeckR,n,view,diff,f0,rough);
    color += aft * ((.094+port*1.47)*left+(.094+starboard*1.47)*right);
    vec3 l=normalize(uDeckL-vWorld);
    vec3 r=normalize(uDeckR-vWorld);
    float shine=wetPath(reflectRay,l)*port+wetPath(reflectRay,r)*starboard;
    color += incandescent * pooled * shine*2.57;
  }
  color += incandescent*(.39*diff+.019*edge) * exp(-.74*dot(vWorld-uCabin,vWorld-uCabin));
  if (vLocal.z<-2.4) {
    vec3 src = normalize(uSearch-vWorld);
    color += searchColor * (2.21*searchlight(vWorld)) * coat(n,view,src,diff,f0,rough);
  }
  color = mix(color, dayLight(diff * 1.6, n, ambient) + env*mix(f0,vec3(.91),edge)*.5, dayK());
  color *= ao;
  float wash = exp(-sq((vLocal.y-.68)*1.27));
  color += env*(.013+.04*weathering)*wash;
  if (vLocal.z>6.16 && vLocal.y<1.33) {
    vec3 dx = vLocal-vec3(sign(vLocal.x)*1.02,.53,6.27);
    color += incandescent * (.016+.076*weathering) * exp(-3.2*length(dx));
  }
  if (lit < -.001) {
    // Interior light seen through salt-streaked glazing. Recessed bands
    // provide view-dependent parallax behind the glass.
    float tangent = axis.x>axis.z ? dot(view.xz,vec2(-uAxis.y,uAxis.x)) : dot(view.xz,uAxis.xy);
    vec2 shift = vec2(tangent,view.y) * vec2(.53,.38);
    float drops = texture2D(uSteel,uv*vec2(.73,.92)+vec2(0.,uTime*.022),-.83).r;
    float cleared=0.;
    if(vLocal.z < -3.24 && axis.z>.72) {
      // Invert the blade's angle to find the last pass in either direction.
      // Rain obscures the swept glass again between passes.
      float pivot = .882*floor(vLocal.x/.882+.5);
      vec2 point = vLocal.xy-vec2(pivot,2.762);
      float angle = atan(-point.x,point.y);
      float phase = uTime*4.24 + pivot*.18;
      float crossing = acos(clamp(angle/.383,-1.,1.));
      float since = min(mod(phase-crossing,6.283185),mod(phase+crossing,6.283185));
      float radius=length(point);
      float reach = smoothstep(.193,.226,radius)*(1.-smoothstep(.838,.881,radius));
      cleared = reach*(1.-smoothstep(.369,.399,abs(angle)))*exp(-.59*since);
      drops=mix(drops,.648,cleared*.86);
    }
    vec2 pane = uv - shift + vec2(.15,.076)*(drops-.65);
    float blinds = smoothstep(.025,.12,abs(fract(pane.x*1.27+.21)-.5));
    float line = smoothstep(2.81,3.79,pane.y);
    float cushion=abs(fract(.694*pane.x+.037)-.5);
    float chair = smoothstep(.091,.148,length(vec2(cushion,max(0.,pane.y-3.001)*.69)));
    float column = smoothstep(.0,.055,abs(fract(.67*pane.x-.1)-.5));
    float inside = (.129+.871*chair)*(.38+.62*column);
    float hot = exp(-7.*sq(fract(pane.x*.593+.37)-.5) - 29.*sq(pane.y-3.502));
    float rivulet = smoothstep(.647,.695,drops-.11*(drips-.646))*(1.-cleared);
    float grime = texture2D(uSteel,uv*1.075).r;
    float glass = sat((.28+line*.53+.61*hot)*(.6+.4*blinds)*(.38+patina*.94) + (drops-.645)*4.71);
    color *= .58;
    float lampsOn = 1. - dayK();
    color += vec3(1.,.383,.067)*pow(-lit,1.6)*glass*1.54*(1.-edge)*inside*(.51+grime*.72)*lampsOn;
    color += vec3(1.,.63,.26)*rivulet*.236*hot*lampsOn;
    color += (vec3(.23,.31,.391)+uFlash)*rivulet*.26;
    color += env*(.213+edge*.69);
  }
  color += max(0.,lit)*vTint*(1. - .85*dayK());
  gl_FragColor = vec4(air(color,-view,length(cameraPosition-vWorld)),1.);
}
