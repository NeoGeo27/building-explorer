// The space scene on the loading screen: a small solar system against nebulae and galaxies.
//
// While a building loads, the camera circles the solar system. When it is ready, the camera travels to the planet
// the building is on, swings round to the site, marks it and closes in to country level, then waits for Enter.
// Enter dives in and hands over to the building view. pick() lets the user choose a place on any body instead.
//
// Units are Earth radii. Sizes and orbits are compressed so everything fits on screen: the Sun is 12, Jupiter 5.2,
// Earth 1; Neptune orbits at 225. The Earth uses the photo map; the other bodies are drawn by a shader (rocky,
// cloudy, banded gas giant or ice giant). All axes are upright, so latitude and longitude work the same everywhere:
// longitude 0 in the middle of the map, east through +Z.
//
// The body being looked at is kept at the world origin (the whole system is shifted), which keeps the numbers
// small and the close-ups steady. The scene draws into its own canvas inside the loader and frees its WebGL
// context once the building has taken over.
import * as THREE from 'three';

const D_IDLE = 3.7;            // camera distance from a planet, in its radii, when it comes into view
const D_COUNTRY = 1.42;        // a country fills the view (Earth radii; scaled by the body's size)
const D_DIVE = 1.03;           // where the hand-over finishes
const SPIN = 0.07;             // a planet's own turn, radians a second
const MIN_SHOW = 1.4;          // seconds the scene is seen before it may move on
const T_TRAVEL = 2.8, T_APPROACH = 2.5, T_DIVE = 1.0;

// ---------- The bodies ----------
// type: earth (photo), rocky, clouds, gas, ice. a: orbit radius around the Sun (or its parent). c: colours.
export const BODIES = [
  { id: 'mercury', name: 'Mercury', r: 0.38, a: 26, type: 'rocky', c: ['#8c8784', '#5f5a57', '#b8b0a8'], seed: 1.3 },
  { id: 'venus', name: 'Venus', r: 0.95, a: 38, type: 'clouds', c: ['#e9d6a6', '#c49a5c', '#f6e7c4'], atm: '#f3dfb2', seed: 2.1 },
  { id: 'earth', name: 'Earth', r: 1, a: 52, type: 'earth', atm: '#5aa0ff' },
  { id: 'moon', name: 'Moon', r: 0.27, a: 4.2, parent: 'earth', type: 'rocky', c: ['#9b9b9b', '#6a6a6a', '#c9c9c9'], seed: 4.7 },
  { id: 'phobos', name: 'Phobos', r: 0.035, a: 1.05, parent: 'mars', type: 'rocky', c: ['#7a6e64', '#4d443d', '#9a8d80'], seed: 9.1 },
  { id: 'deimos', name: 'Deimos', r: 0.025, a: 1.6, parent: 'mars', type: 'rocky', c: ['#8a7d70', '#5b5148', '#a89a8b'], seed: 9.7 },
  { id: 'mars', name: 'Mars', r: 0.53, a: 68, type: 'rocky', map: './img/mars.jpg', c: ['#c1501e', '#7e2d10', '#e08a4a'], caps: 0.86, atm: '#e8a074', seed: 3.3 },
  { id: 'jupiter', name: 'Jupiter', r: 5.2, a: 110, type: 'gas', map: './img/jupiter.jpg', c: ['#e2cfb0', '#a8784e', '#f4ece0', '#c65d3b'], bands: 24, spot: [-0.38, 0.8], turb: 0.16, seed: 5.9 },
  { id: 'io', name: 'Io', r: 0.286, a: 8.4, parent: 'jupiter', type: 'rocky', c: ['#e9d76c', '#c0903a', '#f6efa6'], seed: 10.3 },
  { id: 'europa', name: 'Europa', r: 0.245, a: 10.6, parent: 'jupiter', type: 'rocky', c: ['#ece3d2', '#b4977a', '#f8f4ec'], seed: 11.1 },
  { id: 'ganymede', name: 'Ganymede', r: 0.413, a: 13.6, parent: 'jupiter', type: 'rocky', c: ['#a69d8f', '#6d645a', '#d2c9bb'], seed: 11.9 },
  { id: 'callisto', name: 'Callisto', r: 0.378, a: 18.0, parent: 'jupiter', type: 'rocky', c: ['#6f665c', '#433c35', '#9c9184'], seed: 12.6 },
  { id: 'saturn', name: 'Saturn', r: 4.4, a: 150, type: 'gas', c: ['#ead9ae', '#c7a970', '#f6eedb', '#d9b981'], bands: 30, rings: [1.25, 2.3], turb: 0.045, seed: 6.4 },
  { id: 'rhea', name: 'Rhea', r: 0.12, a: 12.4, parent: 'saturn', type: 'rocky', c: ['#c9c6c1', '#8f8b85', '#e6e3de'], seed: 13.4 },
  { id: 'titan', name: 'Titan', r: 0.404, a: 16.8, parent: 'saturn', type: 'clouds', c: ['#d9a54e', '#b07429', '#ebc77d'], atm: '#e8a656', seed: 14.2 },
  { id: 'uranus', name: 'Uranus', r: 2.0, a: 188, type: 'ice', c: ['#b4ecef', '#8fd3dd', '#d6f7f8'], bands: 9, atm: '#bff2ff', seed: 7.2 },
  { id: 'neptune', name: 'Neptune', r: 1.95, a: 225, type: 'ice', c: ['#4f74e3', '#2e4fb8', '#7b9cf0'], bands: 12, atm: '#7fa6ff', seed: 8.8 },
  { id: 'titania', name: 'Titania', r: 0.124, a: 5.2, parent: 'uranus', type: 'rocky', c: ['#a59c93', '#6c645c', '#c8bfb5'], seed: 15.1 },
  { id: 'oberon', name: 'Oberon', r: 0.119, a: 6.8, parent: 'uranus', type: 'rocky', c: ['#8f857c', '#5a524b', '#b1a79c'], seed: 15.8 },
  { id: 'triton', name: 'Triton', r: 0.212, a: 5.0, parent: 'neptune', type: 'rocky', c: ['#dcc6bc', '#a99189', '#f1e6df'], caps: 0.6, seed: 16.4, retro: true },
];
BODIES.sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0)); // planets before their moons
const SUN_R = 12;
export const bodyById = (id) => BODIES.find((b) => b.id === id) || BODIES[2];

// Direction of a place on a unit sphere in the body's own frame. three.js spheres start the map (u = 0) at -X and
// run east through +Z, so longitude 0 (the middle of the map) faces +X.
export function placeDir(lat, lon) {
  const phi = THREE.MathUtils.degToRad(lon + 180), la = THREE.MathUtils.degToRad(lat);
  return new THREE.Vector3(-Math.cos(phi) * Math.cos(la), Math.sin(la), Math.sin(phi) * Math.cos(la));
}
const dirToLatLon = (v) => [THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y, -1, 1))), THREE.MathUtils.euclideanModulo(THREE.MathUtils.radToDeg(Math.atan2(v.z, -v.x)), 360) - 180];

// The nearest of [name, lat, lon] to a point, with its distance in km (on Earth).
function nearest(cities, lat, lon) {
  let best = null; const R = 6371, r = Math.PI / 180;
  for (const [name, la, lo] of cities) {
    const a = Math.sin((la - lat) * r / 2) ** 2 + Math.cos(lat * r) * Math.cos(la * r) * Math.sin((lo - lon) * r / 2) ** 2;
    const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
    if (!best || km < best.km) best = { name, km };
  }
  return best;
}
// The body list for the picker: planets, then each planet's moons under its name.
function bodyOptions(cur) {
  const o = (b) => `<option value="${b.id}"${b.id === cur ? ' selected' : ''}>${b.name}</option>`;
  const planets = BODIES.filter((b) => !b.parent);
  let html = `<optgroup label="Planets">${planets.map(o).join('')}</optgroup>`;
  for (const p of planets) { const ms = BODIES.filter((b) => b.parent === p.id); if (ms.length) html += `<optgroup label="Moons of ${p.name}">${ms.map(o).join('')}</optgroup>`; }
  return html;
}
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const easeIn = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t);
const easeOut = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) ** 3);
const wrapPi = (a) => THREE.MathUtils.euclideanModulo(a + Math.PI, Math.PI * 2) - Math.PI;

// ---------- Shaders ----------
const NOISE = /* glsl */`
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;} vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);} vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;i=mod289(i);
vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
float n_=0.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.0*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);
vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.0-abs(x)-abs(y);vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));}
float fbm(vec3 p){float f=0.0,a=0.5;for(int i=0;i<5;i++){f+=a*snoise(p);p*=2.03;a*=0.5;}return f;}
`;
const PLANET_VS = /* glsl */`
varying vec3 vP; varying vec3 vN; varying vec3 vW; varying vec2 vUv;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){ vUv = uv; vP = normalize(position); vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
  #include <logdepthbuf_vertex>
}`;
const PLANET_FS = /* glsl */`
uniform vec3 uSun; uniform int uType; uniform vec3 uC1, uC2, uC3, uC4, uAtm; uniform float uSeed, uBands, uCaps, uTime, uAtmK, uTurb, uUseMap; uniform vec2 uSpot; uniform sampler2D uMap;
varying vec3 vP; varying vec3 vN; varying vec3 vW; varying vec2 vUv;
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  vec3 p = vP, col; float lat = p.y;
  vec3 q = p + uSeed;
  if (uUseMap > 0.5) { // a picture of the real surface, with a little fine grain so it holds up close
    col = texture2D(uMap, vUv).rgb * (0.95 + 0.09 * fbm(q * (uType == 2 ? vec3(6.0, 40.0, 6.0) : vec3(30.0))));
  } else if (uType == 0) { // rocky: plains and highlands, crater-like rims, optional polar caps
    float n = fbm(q * 2.6), m = fbm(q * 7.0 + 3.1);
    col = mix(uC2, uC1, smoothstep(-0.35, 0.35, n));
    col = mix(col, uC3, smoothstep(0.15, 0.7, m) * 0.55);
    col *= 0.88 + 0.22 * fbm(q * 14.0);
    float sp = snoise(q * 9.0); col *= 1.0 - 0.18 * smoothstep(0.55, 0.75, sp) + 0.08 * smoothstep(0.75, 0.9, sp);
    if (uCaps > 0.0) col = mix(col, vec3(0.95, 0.94, 0.92), smoothstep(uCaps, uCaps + 0.04, abs(lat) + n * 0.05));
  } else if (uType == 1) { // thick clouds: soft swirled bands
    float w = fbm(q * vec3(1.5, 3.0, 1.5) + vec3(uTime * 0.01, 0.0, 0.0));
    float b = sin((lat + w * 0.35) * 9.0);
    col = mix(uC1, uC2, smoothstep(-0.6, 1.0, b) * 0.6 + w * 0.25);
    col = mix(col, uC3, smoothstep(0.2, 0.8, fbm(q * 4.0)) * 0.35);
  } else if (uType == 2) { // gas giant: bands bent by turbulence, and a storm
    float w = fbm(q * vec3(2.0, 7.0, 2.0)) * uTurb;
    float b = sin((lat + w) * uBands);
    col = mix(uC1, uC2, 0.5 + 0.5 * b);
    col = mix(col, uC3, smoothstep(0.55, 1.0, sin((lat + w * 1.6) * uBands * 0.5 + 1.3)) * 0.7);
    col *= 0.92 + 0.14 * fbm(q * vec3(4.0, 26.0, 4.0));
    if (uSpot.x != 0.0) {
      float lo = atan(p.z, -p.x); vec2 d = vec2(wrap(lo - uSpot.y) * 1.0, (lat - uSpot.x) * 2.4);
      float s = 1.0 - smoothstep(0.06, 0.16, length(d) + snoise(q * 18.0) * 0.02);
      col = mix(col, uC4, s * 0.9);
    }
  } else { // ice giant: smooth, faint bands
    float w = fbm(q * vec3(1.5, 4.0, 1.5)) * 0.3;
    col = mix(uC1, uC2, 0.5 + 0.5 * sin((lat + w) * uBands));
    col = mix(col, uC3, smoothstep(0.75, 1.0, abs(lat)) * 0.5);
  }
  vec3 N = normalize(vN), L = normalize(uSun - vW), V = normalize(cameraPosition - vW);
  float d = dot(N, L);
  float lit = smoothstep(-0.08, 0.35, d) * (0.35 + 0.65 * max(d, 0.0)) + 0.025;
  vec3 c = col * lit * 1.35;
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * uAtmK * smoothstep(-0.25, 0.4, d);
  c += uAtm * rim;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`.replace('wrap(lo - uSpot.y)', 'mod(lo - uSpot.y + 3.14159265, 6.2831853) - 3.14159265');

const SUN_FS = /* glsl */`
uniform float uTime; varying vec3 vP; varying vec3 vN; varying vec3 vW;
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  float n = fbm(vP * 5.0 + vec3(0.0, uTime * 0.03, uTime * 0.02)) * 0.5 + 0.5;
  float g = snoise(vP * 26.0 + uTime * 0.05) * 0.5 + 0.5;
  vec3 V = normalize(cameraPosition - vW); float mu = max(dot(normalize(vN), V), 0.0);
  vec3 c = mix(vec3(1.0, 0.3, 0.03), vec3(1.0, 0.72, 0.3), smoothstep(0.25, 0.8, n)) * (0.7 + 0.45 * g);
  c *= 0.55 + 0.6 * pow(mu, 0.45); // darker towards the limb
  gl_FragColor = vec4(c * 0.85, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const CORONA_FS = /* glsl */`
uniform float uTime, uFlareA, uFlareK; varying vec2 vQ;
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vQ) * 2.6, a = atan(vQ.y, vQ.x);   // r = 1 at the Sun's edge
  if (r < 0.985) discard;
  float h = r - 1.0;
  vec3 dir = vec3(cos(a), sin(a), 0.0);
  // Streamers: long soft rays that drift.
  float s = fbm(vec3(dir.xy * 2.2, uTime * 0.03)) * 0.5 + 0.5;
  float streak = pow(s, 2.0) * exp(-h * 2.6) * 0.55;
  // Tongues: flickering flames along the limb.
  float f = fbm(vec3(dir.xy * 6.0, h * 3.0 - uTime * 0.35)) * 0.5 + 0.5;
  float tongue = smoothstep(0.52, 0.85, f) * exp(-h * 18.0) * 1.6;
  // An eruption at uFlareA.
  float da = abs(mod(a - uFlareA + 3.14159265, 6.2831853) - 3.14159265);
  float reach = 0.08 + 0.55 * uFlareK;
  float erupt = uFlareK * exp(-da * da * 140.0) * smoothstep(reach, reach * 0.3, h) * (0.6 + 0.6 * fbm(vec3(a * 9.0, h * 8.0 - uTime, 1.0)));
  float base = exp(-h * 30.0) * 0.9;
  vec3 c = vec3(1.0, 0.62, 0.25) * (streak + base) + vec3(1.0, 0.42, 0.14) * tongue + vec3(1.0, 0.5, 0.2) * erupt * 2.2;
  float fade = 1.0 - smoothstep(0.75, 1.0, length(vQ));
  gl_FragColor = vec4(c * fade, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const PROM_VS = /* glsl */`
varying vec2 vUv2;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){ vUv2 = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;
const PROM_FS = /* glsl */`
uniform float uTime, uLife, uSeed; varying vec2 vUv2;
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  // Grows from the feet up, glows, then thins and fades.
  float grow = smoothstep(0.0, 0.35, uLife), fade = 1.0 - smoothstep(0.65, 1.0, uLife);
  float along = vUv2.x, mid = 1.0 - abs(along - 0.5) * 2.0;
  if (mid > grow * 1.05) discard;
  float n = snoise(vec3(along * 14.0 + uSeed, vUv2.y * 3.0, uTime * 0.6)) * 0.5 + 0.5;
  float a = (0.35 + 0.65 * n) * fade * smoothstep(0.0, 0.15, grow - mid + 0.1);
  gl_FragColor = vec4(vec3(1.0, 0.38, 0.12) * a * 1.6, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RING_VS = /* glsl */`
varying vec3 vL; varying vec3 vW;
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){ vL = position; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
  #include <logdepthbuf_vertex>
}`;
const RING_FS = /* glsl */`
uniform vec3 uSun, uPlanet; uniform float uIn, uOut, uR; varying vec3 vL; varying vec3 vW;
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  float r = (length(vL.xy) - uIn) / (uOut - uIn);
  if (r < 0.0 || r > 1.0) discard;
  float bands = 0.55 + 0.45 * snoise(vec3(r * 38.0, 0.0, 0.0)) + 0.25 * snoise(vec3(r * 140.0, 1.0, 0.0));
  float gap = smoothstep(0.58, 0.6, r) * (1.0 - smoothstep(0.64, 0.66, r)); // the Cassini division
  float a = clamp(bands, 0.0, 1.0) * (1.0 - gap * 0.9) * smoothstep(0.0, 0.05, r) * (1.0 - smoothstep(0.92, 1.0, r));
  vec3 col = mix(vec3(0.78, 0.68, 0.52), vec3(0.95, 0.9, 0.8), r);
  // The planet's shadow on the rings.
  vec3 L = normalize(uSun - vW), toP = uPlanet - vW; float t = dot(toP, L);
  float sh = (t > 0.0 && length(toP - L * t) < uR) ? 0.25 : 1.0;
  gl_FragColor = vec4(col * sh * 1.2, a * 0.85);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// The far background: nebulae, faint stars and a few galaxies, drawn once into a cube map.
const SKY_FS = /* glsl */`
varying vec3 vP;
${NOISE}
void main(){
  vec3 d = normalize(vP);
  float n1 = fbm(d * 2.2 + 11.0), n2 = fbm(d * 3.7 - 4.0), n3 = fbm(d * 1.3 + 27.0);
  float band = exp(-pow(dot(d, normalize(vec3(0.25, 1.0, -0.35))) * 3.2, 2.0)); // a soft Milky Way band
  vec3 c = vec3(0.004, 0.006, 0.014);
  c += vec3(0.20, 0.10, 0.35) * smoothstep(0.0, 0.9, n1) * 0.55;          // violet
  c += vec3(0.05, 0.20, 0.32) * smoothstep(0.05, 0.85, n2) * 0.5;         // teal
  c += vec3(0.38, 0.10, 0.18) * smoothstep(0.25, 0.95, n3 * n1 + 0.2) * 0.45; // rose
  c *= 0.35 + band * 1.1;
  c += vec3(0.75, 0.78, 0.9) * band * smoothstep(0.1, 0.9, fbm(d * 9.0)) * 0.06;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

// A spiral galaxy drawn into a canvas: a bright core and two to four arms of stars and dust.
function galaxyTexture(seed, hue) {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const x = cv.getContext('2d'); let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  x.globalCompositeOperation = 'lighter';
  const core = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.22);
  core.addColorStop(0, `hsla(${hue + 30}, 70%, 95%, 1)`); core.addColorStop(0.12, `hsla(${hue + 30}, 70%, 85%, 0.8)`); core.addColorStop(0.4, `hsla(${hue + 20}, 60%, 65%, 0.3)`); core.addColorStop(1, 'hsla(0,0%,0%,0)');
  x.fillStyle = core; x.fillRect(0, 0, S, S);
  const arms = 2 + Math.floor(rnd() * 3), twist = 1.6 + rnd() * 1.2;
  const pt = () => {
    const t = Math.pow(rnd(), 0.55), arm = Math.floor(rnd() * arms);
    const ang = arm * (Math.PI * 2 / arms) + t * twist * Math.PI + (rnd() - 0.5) * 1.1 * (1 - t * 0.4);
    const r = t * S * 0.46 * (0.85 + rnd() * 0.3);
    return [S / 2 + Math.cos(ang) * r, S / 2 + Math.sin(ang) * r, t];
  };
  // Soft glow of the arms first (blurred), then the stars over it.
  x.filter = 'blur(6px)';
  for (let i = 0; i < 900; i++) { const [px, py, t] = pt(); x.fillStyle = `hsla(${hue + rnd() * 30}, 50%, 60%, ${0.05 + (1 - t) * 0.08})`; x.beginPath(); x.arc(px, py, 5 + rnd() * 6, 0, Math.PI * 2); x.fill(); }
  x.filter = 'none';
  for (let i = 0; i < 2600; i++) {
    const [px, py, t] = pt(), big = rnd() < 0.04;
    x.fillStyle = big ? `hsla(${hue + (rnd() < 0.5 ? 180 : 0)}, 80%, 80%, 0.5)` : `hsla(${hue + rnd() * 40}, 45%, ${75 + rnd() * 20}%, ${0.05 + (1 - t) * 0.22})`;
    x.beginPath(); x.arc(px, py, big ? 1.3 : 0.5 + rnd() * 0.7, 0, Math.PI * 2); x.fill();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// A soft round glow (for the Sun and the marker).
function glowTexture(stops) {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const x = cv.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  for (const [o, c] of stops) g.addColorStop(o, c);
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Globe {
  constructor(host) {
    this.host = host; this.running = false; this.skip = false; this.state = 'off';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const skip = (e) => { if (this.state === 'travel' || this.state === 'approach' || this.state === 'dive' || this.state === 'leave') { if (!e.target.closest?.('.globe-enter, .globe-pick')) this.skip = true; } };
    host.addEventListener('pointerdown', skip);
    addEventListener('keydown', (e) => { if (e.key !== 'Enter') skip(e); });
  }

  // An arrival in progress (travelling, closing in, waiting for Enter or diving).
  get busy() { return (['travel', 'approach', 'await', 'dive', 'leave'].includes(this.state) || !!this.A) && !this.picking; }
  // Shows the scene (circling the solar system). Safe to call again while it is up.
  start(force = false) {
    if (this.reduced && !force) return false;
    if (this.running) return true;
    try { this.build(); } catch (e) { console.warn('Space scene unavailable', e); this.dispose(); return false; }
    this.running = true; this.shownAt = performance.now(); this.skip = false;
    this.state = 'overview'; this.A = null; this.endEnterUI();
    this.marker.visible = false; this.resize();
    this.host.classList.add('globe');
    this.last = performance.now();
    const loop = (now) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const dt = THREE.MathUtils.clamp((now - this.last) / 1000, 0, 0.1); this.last = now;
      this.frame(dt, now);
    };
    this.raf = requestAnimationFrame(loop);
    return true;
  }

  build() {
    if (this.renderer) return;
    const cv = document.createElement('canvas'); cv.className = 'globe-canvas'; cv.setAttribute('aria-hidden', 'true');
    this.host.prepend(cv); this.canvas = cv;
    const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: false, powerPreference: 'high-performance', preferLowPower: false, logarithmicDepthBuffer: true });
    r.setPixelRatio(Math.min(2, devicePixelRatio)); r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    this.renderer = r;
    const scene = (this.scene = new THREE.Scene());
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.003, 8000);
    this.system = new THREE.Group(); scene.add(this.system);
    this.t = 0; this.yaw = Math.random() * Math.PI * 2; this.el = 0.28; this.az = 0;
    this.orbitT = Math.random() * 1000;
    this.bakeSky();
    // The Sun: a churning surface, a corona and a wide soft glow; it lights everything (no fall-off).
    this.sunMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 } }, vertexShader: PLANET_VS, fragmentShader: SUN_FS });
    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(SUN_R, 64, 48), this.sunMat);
    const glow = (size, stops, op) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(stops), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: op })); s.scale.setScalar(size); return s; };
    this.sunMesh.add(glow(SUN_R * 3.6, [[0, 'rgba(255,230,170,1)'], [0.28, 'rgba(255,170,70,0.55)'], [0.6, 'rgba(255,110,30,0.12)'], [1, 'rgba(0,0,0,0)']], 1));
    this.sunMesh.add(glow(SUN_R * 12, [[0, 'rgba(255,200,120,0.35)'], [0.3, 'rgba(255,150,70,0.08)'], [1, 'rgba(0,0,0,0)']], 0.8));
    this.system.add(this.sunMesh);
    // Corona with flares: a camera-facing quad round the Sun, streamers and flickering tongues of plasma off the
    // limb, and now and then a brighter eruption.
    this.corona = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uFlareA: { value: 0 }, uFlareK: { value: 0 } },
      vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec2 vQ; void main(){ vQ = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n#include <logdepthbuf_vertex>\n}',
      fragmentShader: CORONA_FS,
    }));
    this.corona.scale.setScalar(SUN_R * 2.6); this.corona.renderOrder = 2;
    this.sunMesh.add(this.corona);
    // Prominences: glowing loops of gas standing on the surface, rising, flickering and fading, then forming anew.
    this.proms = [];
    const promMat = () => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uLife: { value: 0 }, uSeed: { value: Math.random() * 10 } }, vertexShader: PROM_VS, fragmentShader: PROM_FS });
    for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.BufferGeometry(), promMat()); m.renderOrder = 1; this.sunMesh.add(m); this.proms.push({ mesh: m, t: -i * 2.3, life: 9 + Math.random() * 6 }); this.spawnProm(this.proms[i]); }
    this.light = new THREE.PointLight(0xfff4e6, 3.2, 0, 0); this.system.add(this.light);
    scene.add(new THREE.AmbientLight(0x8fa3c8, 0.22));
    // Planets and their orbits.
    const tl = new THREE.TextureLoader(), aniso = r.capabilities.getMaxAnisotropy();
    const tex = (url, srgb, cb) => tl.load(url, (t) => { t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; cb?.(t); });
    this.nodes = {};
    const orbitMat = new THREE.LineBasicMaterial({ color: 0x8fb4ff, transparent: true, opacity: 0.16, depthWrite: false });
    this.orbitMat = orbitMat;
    for (const b of BODIES) {
      const holder = new THREE.Group(); holder.name = b.id; // position on its orbit
      const spin = new THREE.Group(); holder.add(spin);      // its own turn
      let mesh;
      if (b.type === 'earth') {
        const map = tex('./img/earth-1k.jpg', true);
        const mat = new THREE.MeshStandardMaterial({ map, normalMap: tex('./img/earth-normal.jpg', false), normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.82, metalness: 0, emissiveMap: map, emissive: new THREE.Color(0.1, 0.11, 0.13) });
        tex('./img/earth-4k.jpg', true, (t) => { mat.map = t; mat.emissiveMap = t; mat.needsUpdate = true; });
        mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), mat);
      } else {
        const C = b.c.map((h) => new THREE.Color(h));
        const mat = new THREE.ShaderMaterial({
          uniforms: { uSun: { value: new THREE.Vector3() }, uType: { value: { rocky: 0, clouds: 1, gas: 2, ice: 3 }[b.type] }, uC1: { value: C[0] }, uC2: { value: C[1] }, uC3: { value: C[2] }, uC4: { value: C[3] || C[0] },
            uAtm: { value: new THREE.Color(b.atm || '#000000') }, uAtmK: { value: b.atm ? 0.9 : 0 }, uSeed: { value: b.seed }, uTurb: { value: b.turb ?? 0.15 }, uBands: { value: b.bands || 10 }, uCaps: { value: b.caps || 0 }, uTime: { value: 0 }, uSpot: { value: new THREE.Vector2(...(b.spot || [0, 0])) }, uMap: { value: null }, uUseMap: { value: 0 } },
          vertexShader: PLANET_VS, fragmentShader: PLANET_FS,
        });
        // Bodies with a surface picture switch to it once it has loaded (until then, the drawn surface).
        if (b.map) tex(b.map, true, (t) => { t.wrapS = THREE.RepeatWrapping; mat.uniforms.uMap.value = t; mat.uniforms.uUseMap.value = 1; });
        mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), mat);
      }
      mesh.scale.setScalar(b.r); spin.add(mesh);
      // A thin glowing rim of air for those that have one.
      if (b.atm) {
        const atm = new THREE.Mesh(new THREE.SphereGeometry(1.05, 64, 48), new THREE.ShaderMaterial({
          transparent: true, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending,
          uniforms: { uColor: { value: new THREE.Color(b.atm) }, uSun: { value: new THREE.Vector3() } },
          vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec3 vN; varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w;\n#include <logdepthbuf_vertex>\n}',
          fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform vec3 uColor, uSun; varying vec3 vN; varying vec3 vW; void main(){\n#include <logdepthbuf_fragment>\n vec3 V = normalize(cameraPosition - vW); float f = pow(clamp(1.0 + dot(normalize(vN), V), 0.0, 1.0), 3.0); float l = smoothstep(-0.3, 0.5, dot(normalize(vN) * -1.0, normalize(uSun - vW))); gl_FragColor = vec4(uColor * f * 1.3 * (0.15 + l), f);\n}',
        }));
        atm.scale.setScalar(b.r); holder.add(atm); b.atmMesh = atm;
      }
      if (b.rings) {
        const [ri, ro] = b.rings;
        const ring = new THREE.Mesh(new THREE.RingGeometry(ri * b.r, ro * b.r, 160, 1), new THREE.ShaderMaterial({
          transparent: true, side: THREE.DoubleSide, depthWrite: false,
          uniforms: { uSun: { value: new THREE.Vector3() }, uPlanet: { value: new THREE.Vector3() }, uIn: { value: ri * b.r }, uOut: { value: ro * b.r }, uR: { value: b.r } },
          vertexShader: RING_VS, fragmentShader: RING_FS,
        }));
        ring.rotation.x = -Math.PI / 2; holder.add(ring); b.ringMesh = ring;
      }
      b.holder = holder; b.spin = spin; b.mesh = mesh; b.phase = Math.random() * Math.PI * 2;
      b.omega = b.parent ? 0.32 / Math.sqrt(b.a) * (b.retro ? -1 : 1) : 0.02 * Math.pow(52 / b.a, 1.5);
      this.nodes[b.id] = b;
      // Orbit line (around the Sun; the Moon's follows the Earth).
      const pts = []; for (let i = 0; i <= 256; i++) { const a = (i / 256) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * b.a, 0, Math.sin(a) * b.a)); }
      // A moon's orbit only shows near its planet.
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), b.parent ? orbitMat.clone() : orbitMat);
      b.orbitLine = line;
      if (b.parent) { this.nodes[b.parent].holder.add(line); this.nodes[b.parent].holder.add(holder); } else { this.system.add(line); this.system.add(holder); }
    }
    this.earth = this.nodes.earth;
    // The site marker: a bright dot and a pulsing ring, on the surface of the body being visited.
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0026, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.0042, 0.0054, 48), new THREE.MeshBasicMaterial({ color: 0x4fb6ff, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.marker = new THREE.Group(); this.marker.add(dot, ring); this.marker.visible = false; this.ring = ring; this.dot = dot;
    this.focus = this.earth; this.focus.spin.add(this.marker);
    this.resize();
    this.onResize = () => this.resize(); addEventListener('resize', this.onResize);
  }

  // Nebulae, stars and galaxies, rendered once into a cube map that becomes the background.
  bakeSky() {
    const r = this.renderer, sky = new THREE.Scene();
    sky.add(new THREE.Mesh(new THREE.SphereGeometry(100, 64, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }', fragmentShader: SKY_FS })));
    // Galaxies: some below the horizon (behind the Sun from the overview), the rest anywhere, at a slant.
    const hues = [210, 30, 280, 190, 340, 45, 230, 300];
    for (let i = 0; i < hues.length; i++) {
      const g = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: galaxyTexture(1234 + i * 977, hues[i]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      // The first three sit evenly round the band the overview camera looks through (about 25° below level).
      const a = i < 3 ? i * (Math.PI * 2 / 3) + Math.random() * 0.6 : Math.random() * Math.PI * 2;
      const y = i < 3 ? -0.38 - Math.random() * 0.15 : Math.random() * 1.6 - 0.8;
      const dir = new THREE.Vector3(Math.cos(a), y, Math.sin(a)).normalize();
      g.position.copy(dir).multiplyScalar(80); g.lookAt(0, 0, 0);
      g.rotateX((Math.random() - 0.5) * 2.0); g.rotateZ(Math.random() * Math.PI);
      g.scale.setScalar(i < 3 ? 12 + Math.random() * 5 : 6 + Math.random() * 7);
      g.material.opacity = i < 3 ? 0.5 : 0.35;
      sky.add(g);
    }
    const rt = new THREE.WebGLCubeRenderTarget(768, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cc = new THREE.CubeCamera(0.1, 500, rt); cc.update(r, sky);
    this.scene.background = rt.texture; this.scene.backgroundIntensity = 1;
    this.skyRT = rt;
    sky.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    // A few hundred crisp near stars on top.
    const n = 2600, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      new THREE.Vector3().randomDirection().multiplyScalar(3000).toArray(pos, i * 3);
      const b = 0.25 + Math.random() ** 5 * 1.4; col[i * 3] = b * (0.85 + Math.random() * 0.15); col[i * 3 + 1] = b * 0.92; col[i * 3 + 2] = b;
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false }));
    this.scene.add(this.stars);
  }

  resize() {
    if (!this.renderer) return;
    const w = this.host.clientWidth || innerWidth, h = this.host.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h;
    this.fit = Math.max(1, (h / w) * 0.95); // keep a whole planet in view on narrow screens
    this.camera.updateProjectionMatrix();
  }

  // A prominence: an arch between two nearby points on the Sun, lifted into a loop, as a glowing tube.
  spawnProm(P) {
    const a = new THREE.Vector3().randomDirection(), t = new THREE.Vector3().randomDirection().cross(a).normalize();
    const span = 0.12 + Math.random() * 0.2, b = a.clone().applyAxisAngle(t, span);
    const lift = 0.18 + Math.random() * 0.35, pts = [];
    for (let i = 0; i <= 40; i++) { const u = i / 40; const p = a.clone().lerp(b, u).normalize(); p.multiplyScalar(SUN_R * (0.99 + lift * Math.sin(Math.PI * u) * (1 + 0.15 * Math.sin(u * 9 + span * 20)))); pts.push(p); }
    P.mesh.geometry.dispose();
    P.mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, SUN_R * (0.012 + Math.random() * 0.012), 8, false);
    P.t = Math.min(P.t, 0); P.life = 9 + Math.random() * 7;
  }
  // Where each body is, in the system's frame (Sun at its origin).
  bodyPos(b, out = new THREE.Vector3()) {
    out.set(Math.cos(b.phase + this.orbitT * b.omega) * b.a, 0, Math.sin(b.phase + this.orbitT * b.omega) * b.a);
    if (b.parent) out.multiplyScalar(this.nodes[b.parent].holder.userData.vis || 1).add(this.bodyPos(this.nodes[b.parent], new THREE.Vector3()));
    return out;
  }
  // Moves the marker (and what the camera visits) to another body.
  setFocus(b) {
    if (this.focus === b) return;
    const before = this.camera.position.clone().sub(this.system.position);
    this.focus = b; b.spin.add(this.marker);
    this.updateSystem(0);
    this.camera.position.copy(before).add(this.system.position);
  }
  // Orbits on, bodies placed, and the whole system shifted so the focused body sits at the origin. Far bodies are
  // drawn larger (never smaller than a few pixels), so the overview shows them all.
  updateSystem(dt) {
    this.orbitT += dt; this.t += dt;
    const cam = this.camera.position, tmp = new THREE.Vector3();
    for (const b of BODIES) {
      // A moon sits in its planet's (scaled) frame, so its orbit grows with the planet's drawn size.
      if (b.parent) b.holder.position.set(Math.cos(b.phase + this.orbitT * b.omega) * b.a, 0, Math.sin(b.phase + this.orbitT * b.omega) * b.a);
      else this.bodyPos(b, b.holder.position);
    }
    const fp = this.bodyPos(this.focus);
    this.system.position.copy(fp).negate();
    this.system.updateMatrixWorld(true);
    const sun = this.system.position;
    for (const b of BODIES) {
      const wp = b.holder.getWorldPosition(tmp), dist = wp.distanceTo(cam);
      // A moon is already scaled with its planet, so only the rest of the way.
      const pv = b.parent ? this.nodes[b.parent].holder.userData.vis || 1 : 1, rr = b.r * pv;
      // Planets never shrink below a few pixels. Moons keep their true size against their planet, down to a dot
      // about a quarter of that (so Titan stays a speck beside Saturn instead of matching it).
      const floor = b.parent && b !== this.focus && this.nodes[b.parent] !== this.focus ? 0.0015 : b.parent && b !== this.focus ? 0.0022 : 0.006;
      const vis = b === this.focus ? Math.max(1, 0.006 * dist / rr * Math.min(1, dist / 40)) : Math.max(1, floor * dist / rr);
      b.holder.scale.setScalar(vis); b.holder.userData.vis = vis;
      b.spin.rotation.y = b === this.focus ? this.yaw : (b.spinA = (b.spinA || 0) + SPIN * dt * 0.6);
      const m = b.mesh.material;
      if (m.uniforms) { m.uniforms.uSun.value.copy(sun); m.uniforms.uTime.value = this.t; }
      if (b.atmMesh) b.atmMesh.material.uniforms.uSun.value.copy(sun);
      if (b.ringMesh) { b.ringMesh.material.uniforms.uSun.value.copy(sun); b.ringMesh.material.uniforms.uPlanet.value.copy(wp); b.ringMesh.material.uniforms.uR.value = b.r * vis; }
    }
    this.sunMat.uniforms.uTime.value = this.t;
    if (this.corona) {
      const cu = this.corona.material.uniforms; cu.uTime.value = this.t;
      // An eruption every so often: a bright tongue at one angle that rises and fades over a few seconds.
      const cyc = 7.5, ph = (this.t % cyc) / cyc, n = Math.floor(this.t / cyc);
      cu.uFlareA.value = (Math.sin(n * 12.9898) * 43758.5453 % 1) * Math.PI * 2;
      cu.uFlareK.value = ph < 0.45 ? Math.sin(ph / 0.45 * Math.PI) : 0;
      this.corona.quaternion.copy(this.camera.quaternion); // face the camera (the Sun itself is not rotated)
      for (const P of this.proms) {
        P.t += dt; if (P.t > P.life) { P.t = 0; this.spawnProm(P); }
        const u = P.mesh.material.uniforms; u.uTime.value = this.t; u.uLife.value = Math.max(0, P.t) / P.life;
      }
    }
    // Orbit lines fade as the camera closes in on a planet.
    this.orbitMat.opacity = 0.16 * THREE.MathUtils.smoothstep(cam.length(), 15, 120);
    for (const b of BODIES) if (b.parent) {
      const P = this.nodes[b.parent], d = P.holder.getWorldPosition(tmp).distanceTo(cam);
      b.orbitLine.material.opacity = 0.2 * (1 - THREE.MathUtils.smoothstep(d, P.r * 18, P.r * 45))
        * (b === this.focus ? THREE.MathUtils.smoothstep(b.holder.getWorldPosition(tmp).distanceTo(cam), b.r * 10, b.r * 40) : 1);
      b.orbitLine.visible = b.orbitLine.material.opacity > 0.005;
    }
  }

  // The camera around the focused body: azimuth, elevation and distance (in the body's radii times this one).
  focusCam(az, el, dist, out = new THREE.Vector3()) {
    const cosE = Math.cos(el);
    return out.set(Math.sin(az) * cosE, Math.sin(el), Math.cos(az) * cosE).multiplyScalar(dist * this.focus.r);
  }
  // Overview: high above the Sun, slowly circling.
  overviewCam(out = new THREE.Vector3()) {
    const th = this.t * 0.03 + 0.6, R = 470 * this.fit, H = 250 * this.fit;
    return out.set(Math.sin(th) * R, H, Math.cos(th) * R).add(this.system.position);
  }
  // The camera faces the body from a little to the side of the Sun, so the site is in daylight.
  sunAz() { const s = this.system.position; return Math.atan2(s.x, s.z) + 0.85; }

  frame(dt, now) {
    const st = this.state, A = this.A || {};
    const sp = this.skip ? 3 : 1;
    this.updateSystem(st === 'overview' || st === 'travel' || st === 'leave' ? dt : dt * 0.25);
    const c = this.camera; let look = new THREE.Vector3();
    if (st === 'overview') {
      this.overviewCam(c.position); look.copy(this.system.position);
      // With the panel up (after going back out), aim a little low so the Sun sits above the logo.
      const lk = THREE.MathUtils.clamp(dt * 2, 0, 1), lf = THREE.MathUtils.clamp(this.ovLift || 0, 0, 1);
      this.ovLift = THREE.MathUtils.clamp(lf + ((this.enterUI ? 1 : 0) - lf) * lk, 0, 1);
      look.y -= 95 * this.fit * this.ovLift;
      this.yaw += SPIN * dt;
    } else if (st === 'leave') {
      // Back out: the reverse of the trip in, ending on the circling overview (so it carries straight on).
      const L = this.L; L.t += dt * sp; const k = ease(L.t / L.T);
      const toPos = this.overviewCam(), d0 = L.from.length(), d1 = toPos.length();
      const d = Math.exp(Math.log(d0) + (Math.log(d1) - Math.log(d0)) * k);
      c.position.copy(L.from.clone().normalize().lerp(toPos.clone().normalize(), k).normalize().multiplyScalar(d));
      look.copy(L.look0).lerp(this.system.position, ease(Math.min(1, L.t / L.T * 1.25)));
      this.yaw += SPIN * dt;
      if (L.t >= L.T) { this.state = 'overview'; this.L = null; L.then?.(); }
    } else if (st === 'travel') {
      // From wherever the camera was, out of the overview, to the planet: distance shrinks exponentially, the
      // view turns from the Sun to the planet.
      A.t += dt * sp; const k = ease(A.t / A.T);
      const toPos = this.focusCam(A.az, A.el, D_IDLE * this.fit);
      const d0 = A.from.length(), d1 = toPos.length(), d = Math.exp(Math.log(d0) + (Math.log(d1) - Math.log(d0)) * k);
      const dir = A.from.clone().normalize().lerp(toPos.clone().normalize(), k).normalize();
      c.position.copy(dir.multiplyScalar(d));
      look.copy(A.look0).lerp(new THREE.Vector3(), ease(Math.min(1, A.t / A.T * 1.4)));
      if (!this.picking) this.yaw += SPIN * dt;
      if (A.t >= A.T) { this.az = A.az; this.el = A.el; A.next(); }
    } else if (st === 'approach' || st === 'dive' || st === 'await') {
      // Swing the planet so the site faces the camera, tilt to its latitude, close in to the country.
      if (st === 'approach') A.t += dt * sp; else if (st === 'dive') A.td += dt * sp;
      const t = A.t;
      this.yaw = A.yaw0 + (A.yaw1 - A.yaw0) * easeOut(t / 1.7);
      this.el = A.el0 + (A.el1 - A.el0) * ease(t / 1.7);
      let dist = A.d0 + (D_COUNTRY - A.d0) * ease((t - 0.5) / 2.0);
      if (st === 'dive') dist += (D_DIVE - D_COUNTRY) * easeIn(A.td / T_DIVE);
      this.marker.visible = A.picked || t > 1.1;
      this.dot.material.opacity = A.picked ? 1 : Math.min(1, (t - 1.1) * 3);
      this.focusCam(this.az, this.el, dist, c.position);
      // Frame the site in the upper part of the view (the logo and Enter sit below); centred again for the dive.
      const lift = 0.16 * ease((t - 0.8) / 1.7) * (st === 'dive' ? 1 - ease(A.td / (T_DIVE * 0.8)) : 1);
      if (lift > 0) { const up = new THREE.Vector3(0, 1, 0).sub(c.position.clone().normalize().multiplyScalar(c.position.y / c.position.length())).normalize(); look.copy(up).multiplyScalar(-lift * (dist - 1) * this.focus.r * 1.6); }
      if (st === 'approach' && t >= T_APPROACH) A.reached();
      if (st === 'dive') {
        if (!A.handed && A.td >= 0.1) { A.handed = true; A.onHandover?.(); }
        if (A.td >= T_DIVE) { this.finish(); return; }
      }
    } else if (st === 'pick' && !this.picking) { this.state = 'overview'; this.renderer.render(this.scene, c); return; }
    else if (st === 'pick') {
      const P = this.picking, G = P.glide;
      if (G) { G.t = Math.min(1, G.t + dt / 1.1); const k = ease(G.t); this.yaw = G.yaw0 + (G.yaw1 - G.yaw0) * k; this.el = G.el0 + (G.el1 - G.el0) * k; P.dist = G.d0 + (G.d1 - G.d0) * k; if (G.t >= 1) P.glide = null; }
      // Close in, the view turns about the planet; zoomed out, about the Sun, so the whole system can be turned.
      const far = THREE.MathUtils.smoothstep(P.dist * this.focus.r, 30, 260);
      look.copy(this.system.position).multiplyScalar(far);
      this.focusCam(this.az, this.el, P.dist, c.position).add(look);
      this.dot.material.opacity = 1;
    }
    const pulse = (now / 1000 * 1.4) % 1;
    this.ring.scale.setScalar(1 + pulse * 1.6); this.ring.material.opacity = (1 - pulse) * 0.9;
    // The marker sits on the surface and keeps its size relative to the body (the camera keeps its distance in radii).
    this.marker.scale.setScalar(this.focus.r);
    c.up.set(0, 1, 0); c.lookAt(look); this.lastLook = look;
    this.renderer.render(this.scene, c);
  }

  // From the overview (or another body) to the site on body, then: confirm → wait for Enter (showing title),
  // otherwise straight on into the dive. onHandover is called when the building view should take over;
  // resolves when the scene is done.
  arrive(lat, lon, { body = 'earth', confirm = false, title = '', subtitle = '', onHandover } = {}) {
    this.target = [lat, lon, body];
    if (!this.running) { onHandover?.(); return Promise.resolve(); }
    return new Promise((resolve) => {
      let P = this.picking; this.picking = null; this.endPickUI();
      const wait = P ? 0 : Math.max(0, MIN_SHOW * 1000 - (performance.now() - this.shownAt));
      setTimeout(() => {
        if (!this.running) { onHandover?.(); resolve(); return; }
        const B = this.nodes[body] || this.earth;
        const d = placeDir(lat, lon);
        const A = (this.A = { onHandover, resolve, picked: !!P, confirm });
        const approach = () => {
          // Turn the planet so the site faces the camera; onwards in its spin, at least a quarter turn unless
          // the user has just picked it (then the short way).
          const want = this.az - Math.atan2(d.x, d.z);
          let y1 = want + Math.ceil((this.yaw - want) / (Math.PI * 2)) * Math.PI * 2;
          if (P) y1 = this.yaw + wrapPi(want - this.yaw); else if (y1 - this.yaw < Math.PI * 0.5) y1 += Math.PI * 2;
          Object.assign(A, { t: 0, td: 0, yaw0: this.yaw, yaw1: y1, el0: this.el, el1: THREE.MathUtils.degToRad(lat), d0: P ? P.dist : D_IDLE * this.fit });
          this.marker.position.copy(d).multiplyScalar(1.0015 * this.focus.r); this.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
          this.state = 'approach';
        };
        A.reached = () => {
          if (!confirm) { this.state = 'dive'; return; }
          this.state = 'await'; this.skip = false;
          // Enter dives in; the small link under it goes back out to the solar system, from where "Fly to …"
          // comes back here.
          this.showEnter(title, subtitle, () => { this.endEnterUI(); this.state = 'dive'; }, {
            back: () => this.leave(() => this.showEnter(title, subtitle, () => { this.endEnterUI(true); P = null; A.picked = false; A.restart(); }, { label: `Fly to ${subtitle || title || 'the site'}` })),
          });
        };
        // Travel there (from the overview, or from another body).
        A.restart = () => {
          this.setFocus(B);
          A.T = this.state === 'overview' ? T_TRAVEL : 1.8;
          A.t = 0; A.from = this.camera.position.clone(); A.look0 = this.state === 'overview' ? this.system.position.clone() : new THREE.Vector3();
          A.az = this.sunAz(); A.el = 0.25;
          A.next = approach;
          this.state = 'travel';
        };
        if (P && this.focus === B) { approach(); return; }
        A.restart();
      }, wait);
    });
  }

  // The Enter panel: the building's name, where it is, and the button.
  // label: the main button's text; back: when given, a small link under it that leaves for the solar system.
  showEnter(title, subtitle, go, { label = 'Enter', back = null } = {}) {
    this.endEnterUI();
    const ui = document.createElement('div'); ui.className = 'globe-enter';
    ui.innerHTML = `<div class="ge-logo"></div><div class="ge-text"><b></b><small></small></div><button type="button" class="ge-go"></button>${back ? '<button type="button" class="ge-back">Back to the solar system</button>' : ''}`;
    ui.querySelector('.ge-go').textContent = label;
    if (back) ui.querySelector('.ge-back').addEventListener('click', () => { removeEventListener('keydown', key, true); back(); });
    const logo = this.host.querySelector('.box .logo'); if (logo) ui.querySelector('.ge-logo').append(logo.cloneNode(true));
    ui.querySelector('b').textContent = title || 'Your building'; ui.querySelector('small').textContent = subtitle || '';
    this.host.append(ui); this.enterUI = ui;
    this.host.classList.add('await');
    const btn = ui.querySelector('.ge-go');
    btn.focus({ preventScroll: true }); // keyboard and screen-reader users land on the way in
    const key = (e) => { if (e.key === 'Enter' && !e.target.closest?.('input, textarea, select')) { e.preventDefault(); done(); } };
    const done = () => { removeEventListener('keydown', key, true); go(); };
    btn.addEventListener('click', done);
    addEventListener('keydown', key, true);
    this.enterKey = key;
    setTimeout(() => btn.focus({ preventScroll: true }), 50);
  }
  endEnterUI(keepLook = false) {
    if (this.enterKey) removeEventListener('keydown', this.enterKey, true);
    this.enterKey = null; this.enterUI?.remove(); this.enterUI = null;
    if (!keepLook) this.host.classList.remove('await');
  }
  // Out from the site to the solar system overview, then then(). The panel stays hidden on the way.
  leave(then) {
    this.endEnterUI(true);
    this.skip = false;
    this.L = { t: 0, T: 2.6, from: this.camera.position.clone(), look0: this.lastLook ? this.lastLook.clone() : new THREE.Vector3(), then };
    this.state = 'leave';
  }

  // Lets the user choose a place: pick the body, drag to turn, scroll or pinch to zoom, click to drop the pin,
  // or search a city (on Earth). cities: [[name, lat, lon], ...]. Resolves to { lat, lon, name, body } or null.
  // Leaves the scene up after a choice, so arrive() can dive to it; stop() it after a cancel.
  pick(lat, lon, body = 'earth', cities = []) {
    if (this.state === 'dive' || this.state === 'approach' || this.state === 'travel' || this.state === 'await') this.finish();
    if (!this.start(true)) return Promise.resolve(null);
    this.host.classList.add('picking'); this.resize();
    this.setFocus(this.nodes[body] || this.earth);
    this.updateSystem(0);
    this.az = this.sunAz();
    const d = placeDir(lat, lon);
    this.yaw = this.az - Math.atan2(d.x, d.z); this.el = THREE.MathUtils.degToRad(lat);
    const P = (this.picking = { lat, lon, body: this.focus.id, dist: 2.1, glide: null, pointers: new Map(), moved: 0 });
    this.state = 'pick';
    const onEarth = () => this.focus.id === 'earth';
    const setPin = (la, lo) => {
      P.lat = la; P.lon = lo; P.body = this.focus.id;
      const v = placeDir(la, lo);
      this.marker.position.copy(v).multiplyScalar(1.0015 * this.focus.r); this.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v); this.marker.visible = true;
      const near = onEarth() ? nearest(cities, la, lo) : null;
      P.name = near && near.km < 120 ? near.name : (onEarth() ? '' : this.focus.name);
      where.textContent = `${onEarth() ? '' : this.focus.name + ' · '}${Math.abs(la).toFixed(3)}° ${la >= 0 ? 'N' : 'S'}, ${Math.abs(lo).toFixed(3)}° ${lo >= 0 ? 'E' : 'W'}${near && near.km < 120 ? ` · ${near.km < 15 ? 'in' : 'near'} ${near.name}` : ''}`;
    };
    const glideTo = (la, lo, d1 = 1.55) => {
      const v = placeDir(la, lo), want = this.az - Math.atan2(v.x, v.z);
      P.glide = { t: 0, yaw0: this.yaw, yaw1: this.yaw + wrapPi(want - this.yaw), el0: this.el, el1: THREE.MathUtils.degToRad(la), d0: P.dist, d1 };
    };
    // The panel.
    const ui = document.createElement('div'); ui.className = 'globe-pick';
    ui.innerHTML = `<div class="gp-card" role="dialog" aria-label="Choose the building's location">
      <b>Where is this building?</b><small>${matchMedia('(pointer: coarse)').matches ? 'Drag to turn · pinch to zoom · tap to place the pin. Zoom right out to turn the solar system and tap another planet or moon.' : 'Drag to turn · scroll to zoom · click to place the pin. Zoom right out to turn the solar system and click another planet or moon.'}</small>
      <select class="gp-body" aria-label="Planet or moon">${bodyOptions(this.focus.id)}</select>
      <input type="search" class="gp-search" list="gp-cities" placeholder="Search a city" aria-label="Search a city"><datalist id="gp-cities">${cities.map(([n]) => `<option value="${n}"></option>`).join('')}</datalist>
      <div class="gp-where" aria-live="polite"></div>
      <div class="gp-row"><button type="button" class="btn" data-gp="cancel">Cancel</button><button type="button" class="btn primary" data-gp="ok">Use this location</button></div></div>`;
    this.host.append(ui); this.pickUI = ui;
    ui.querySelector('.gp-body').focus({ preventScroll: true }); // focus moves into the card
    const where = ui.querySelector('.gp-where'), search = ui.querySelector('.gp-search');
    search.hidden = !onEarth();
    setPin(lat, lon);
    search.addEventListener('change', () => {
      const c = cities.find(([n]) => n.toLowerCase() === search.value.trim().toLowerCase()); if (!c) return;
      setPin(c[1], c[2]); glideTo(c[1], c[2]); search.blur();
    });
    // Another body: the camera flies across, the pin goes to the middle of the side facing the Sun.
    const sel = ui.querySelector('.gp-body');
    sel.addEventListener('change', () => {
      const B = this.nodes[sel.value]; if (!B || B === this.focus) return; sel.blur();
      const from = this.camera.position.clone().sub(this.system.position), lk = (this.lastLook || new THREE.Vector3()).clone().sub(this.system.position);
      this.setFocus(B); this.updateSystem(0);
      this.camera.position.copy(from).add(this.system.position); lk.add(this.system.position);
      // Arrive facing latitude 0, longitude 0, with the pin there.
      const el = B.rings ? 0.42 : 0;
      this.az = this.sunAz(); this.el = el; this.yaw = this.az - Math.PI / 2; P.glide = null;
      this.A = { t: 0, T: this.camera.position.length() > 60 ? 2.4 : 1.6, from: this.camera.position.clone(), look0: lk, az: this.az, el, next: () => { this.state = 'pick'; P.dist = D_IDLE * this.fit; } };
      this.state = 'travel';
      search.hidden = !onEarth();
      setPin(0, 0);
    });
    // Turning, zooming and pinning.
    const cv = this.canvas, rc = new THREE.Raycaster(), ndc = new THREE.Vector2();
    const down = (e) => { if (this.state !== 'pick') return; cv.setPointerCapture(e.pointerId); P.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); P.moved = 0; P.glide = null; P.pinch = null; };
    // Zoomed out past a planet's neighbourhood, dragging turns the whole system and a click chooses a body.
    const maxDist = () => (760 * this.fit) / this.focus.r, isFar = () => P.dist * this.focus.r > 12 * Math.max(1, this.focus.r);
    const bodyAt = (e) => {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, v = new THREE.Vector3();
      let best = null, bd = 22;
      for (const b of BODIES) {
        if (!b.holder) continue;
        b.holder.getWorldPosition(v).project(this.camera); if (v.z > 1) continue;
        const d = Math.hypot((v.x * 0.5 + 0.5) * r.width - x, (-v.y * 0.5 + 0.5) * r.height - y) - (b.parent ? 0 : 4); // planets win ties
        if (d < bd) { bd = d; best = b; }
      }
      return best;
    };
    const move = (e) => {
      if (!P.pointers.size && this.state === 'pick') { const b = isFar() ? bodyAt(e) : null; cv.title = b ? b.name : ''; cv.classList.toggle('hot', !!b); }
      const q = P.pointers.get(e.pointerId); if (!q) return;
      const dx = e.clientX - q.x, dy = e.clientY - q.y; q.x = e.clientX; q.y = e.clientY;
      if (P.pointers.size === 2) {
        const [a, b] = [...P.pointers.values()], dd = Math.hypot(a.x - b.x, a.y - b.y);
        if (P.pinch) P.dist = THREE.MathUtils.clamp(P.dist * (P.pinch / dd), 1.08, maxDist());
        P.pinch = dd; P.moved += 10; return;
      }
      P.moved += Math.abs(dx) + Math.abs(dy);
      if (isFar()) { this.az -= dx * 0.005; this.el = THREE.MathUtils.clamp(this.el + dy * 0.005, -1.45, 1.45); return; } // orbit the system
      const k = Math.min(0.006, (P.dist - 1) * 0.0032 + 0.0004); // slower when close
      this.yaw += dx * k; this.el = THREE.MathUtils.clamp(this.el + dy * k, -1.35, 1.35);
    };
    const up = (e) => {
      const q = P.pointers.get(e.pointerId); P.pointers.delete(e.pointerId); if (P.pointers.size < 2) P.pinch = null;
      if (!q || P.moved > 5 || this.state !== 'pick') return;
      const r = cv.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      if (isFar()) {
        // Out in the system: go to the body that was clicked (or back down to the one in hand).
        const b = bodyAt(e); if (!b) return;
        if (b !== this.focus) { sel.value = b.id; sel.dispatchEvent(new Event('change')); }
        else P.glide = { t: 0, yaw0: this.yaw, yaw1: this.yaw, el0: this.el, el1: THREE.MathUtils.clamp(this.el, -1.2, 1.2), d0: P.dist, d1: 2.1 };
        return;
      }
      rc.setFromCamera(ndc, this.camera);
      const hit = rc.intersectObject(this.focus.mesh, false)[0]; if (!hit) return;
      const v = this.focus.mesh.worldToLocal(hit.point.clone()).normalize();
      setPin(...dirToLatLon(v));
    };
    const wheel = (e) => { e.preventDefault(); if (this.state !== 'pick') return; P.glide = null; P.dist = THREE.MathUtils.clamp(P.dist * Math.exp(e.deltaY * 0.0012), 1.08, maxDist()); };
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.style.touchAction = 'none';
    return new Promise((resolve) => {
      const done = (val) => {
        removeEventListener('keydown', key, true);
        cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); cv.removeEventListener('wheel', wheel);
        cv.title = ''; cv.classList.remove('hot');
        if (!val) { this.picking = null; this.endPickUI(); }
        resolve(val);
      };
      const result = () => ({ lat: P.lat, lon: P.lon, name: P.name, body: P.body });
      const key = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(null); }
        else if (e.key === 'Enter' && e.target !== search) { e.preventDefault(); e.stopImmediatePropagation(); done(result()); }
      };
      addEventListener('keydown', key, true);
      ui.querySelector('[data-gp="cancel"]').addEventListener('click', () => done(null));
      ui.querySelector('[data-gp="ok"]').addEventListener('click', () => done(result()));
    });
  }
  endPickUI() { this.pickUI?.remove(); this.pickUI = null; this.host.classList.remove('picking-ui'); }

  finish() {
    const A = this.A; this.A = null;
    if (A && !A.handed) A.onHandover?.();
    this.endEnterUI();
    this.stop();
    A?.resolve?.();
  }
  // Stops at once (also when loading failed).
  stop() {
    this.running = false; this.state = 'off'; cancelAnimationFrame(this.raf);
    this.endEnterUI();
    // Let the loader fade out before freeing the canvas (and dropping the dark look).
    clearTimeout(this.freeT); this.freeT = setTimeout(() => { if (!this.running) this.dispose(); }, 1200);
  }
  dispose() {
    removeEventListener('resize', this.onResize);
    if (this.renderer) {
      this.scene?.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; if (m) { for (const k of ['map', 'normalMap', 'emissiveMap']) m[k]?.dispose?.(); m.dispose?.(); } });
      this.skyRT?.dispose();
      this.renderer.dispose(); this.renderer.forceContextLoss?.();
    }
    this.canvas?.remove();
    this.host.classList.remove('globe', 'picking', 'await');
    for (const b of BODIES) { delete b.holder; delete b.spin; delete b.mesh; delete b.atmMesh; delete b.ringMesh; delete b.orbitLine; }
    this.renderer = this.scene = this.canvas = null;
  }
}
