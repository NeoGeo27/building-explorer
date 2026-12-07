// Core renderer: physically based lighting, environment, post-processing and model management.
import { isPlantHit } from './damage.js';
import { textureSharpness } from './textures.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { SectionCaps } from './section.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { SsgiPass } from './ssgi.js';
import { PassTimer } from './gputime.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { makeMaterial, groundShader, setFastGlass, realProps, setEnvLight, SHARED } from './materials.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// A lamp is not a mathematical point. Inverse-square from a true point means the brightness keeps doubling as
// a surface comes closer, so anything within arm's reach of a fitting - a wall behind a sconce, the ground
// under a fire - clips to flat white with no shading left in it. three's only guard is a clamp at 0.1 m, by
// which point the lamp is already 100x. Every lamp is therefore given a size: inside that radius the
// brightness stops rising, the way it does on a real bulb or flame. The size is taken from the lamp's own
// reach, which already follows how bright it is.
{
  const K = THREE.ShaderChunk.lights_pars_begin;
  const from = 'float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );';
  const to = 'float softRadius = cutoffDistance > 0.0 ? cutoffDistance * 0.085 : 0.3;\n\tfloat distanceFalloff = 1.0 / max( pow( max( lightDistance, softRadius ), decayExponent ), 0.01 );';
  if (K.includes(from)) THREE.ShaderChunk.lights_pars_begin = K.replace(from, to);
  else console.warn('Light falloff not patched: three has changed getDistanceAttenuation');
}

// A shiny surface lit through a fine normal map holds more highlight detail than a pixel can carry. Where the
// detail falls below a pixel - a grain of wood across a worktop, a car's flank as it drives away, a brick wall
// at a grazing angle - each pixel lands on whichever part of that detail it happened to sample, and the answer
// changes with every small movement of the camera. That reads as a shimmer, a crawling moire in the highlight,
// a flicker along the back of a car.
//
// The fix is the standard one (Tokuyoshi and Kaplanyan): measure how much the shading normal varies across the
// pixel, which is what the derivative of the normal gives, and widen the highlight by that much. A pixel whose
// normal is steady is left alone; one whose normal swings about gets a rougher, broader highlight that covers
// everything the pixel can see - so the average is drawn rather than one arbitrary sample of it, and it stays
// put when the camera moves. The cap keeps a mirror from being turned to matte by one awkward edge.
//
// It goes in lights_physical_fragment, which only the standard and physical materials use and which is the
// moment the shading normal is final and the roughness has not yet been read.
{
  const K = THREE.ShaderChunk.lights_physical_fragment;
  const gsaa = `
	// Geometric specular antialiasing: widen the highlight to cover the normal's variation across this pixel.
	{
		vec3 exNdx = dFdx( normal ), exNdy = dFdy( normal );
		float exVar = 0.25 * ( dot( exNdx, exNdx ) + dot( exNdy, exNdy ) );
		float exA = roughnessFactor * roughnessFactor;
		roughnessFactor = sqrt( min( 1.0, exA + min( 2.0 * exVar, 0.18 ) ) );
	}
`;
  if (K.includes('material.roughness = max( roughnessFactor, 0.0525 );')) THREE.ShaderChunk.lights_physical_fragment = gsaa + K;
  else console.warn('Specular antialiasing not patched: three has changed lights_physical_fragment');
}

export const HDRIS = [
  { id: 'venice_sunset_1k', name: 'Venice sunset' },
  { id: 'spruit_sunrise_1k', name: 'Spruit sunrise' },
  { id: 'blouberg_sunrise_2_1k', name: 'Blouberg sunrise' },
  { id: 'quarry_01_1k', name: 'Quarry, overcast' },
  { id: 'royal_esplanade_1k', name: 'Royal esplanade' },
  { id: 'pedestrian_overpass_1k', name: 'Pedestrian overpass' },
  { id: 'moonless_golf_1k', name: 'Moonless golf, night' },
  { id: 'indoor_room_009_1k', name: 'Shopping arcade, indoor' },
];

export const TONEMAPS = { AgX: THREE.AgXToneMapping, ACES: THREE.ACESFilmicToneMapping, Neutral: THREE.NeutralToneMapping, Cineon: THREE.CineonToneMapping, Reinhard: THREE.ReinhardToneMapping, Linear: THREE.LinearToneMapping };

export function defaultSettings() {
  return {
    env: { mode: 'sky', hdri: 'venice_sunset_1k', rot: 0, intensity: 1, light: 1, skyReflect: false, reflectHdri: 'venice_sunset_1k', reflectIntensity: 1, bg: 'env', blur: 0.15, bgColor: '#20252a', grounded: 18 },
    site: { lat: null, lon: null, name: '', body: 'earth' }, // where the building is (Sun & sky › City); the loading globe flies there
    sun: { day: 105, hour: 13.5, lat: 38, north: 0, intensity: 1, shadows: true, shadowRes: 4096, penumbra: 2, cloud: 0.0, autoColor: true, temp: 5600, az: 220, el: 35 },
    sky: { turbidity: 3.2, rayleigh: 1.4, mie: 0.004, clouds: 0, cloudShift: 0.3 },
    tone: { map: 'Neutral', ev: 0.3, autoEV: true, indoorEV: 0.7 },
    fx: { ao: true, aoRadius: 0.55, aoIntensity: 1.0, aoInterior: 0.45, bloom: true, bloomStrength: 0.22, bloomRadius: 0.3, bloomThreshold: 1.6, dof: false, focus: 12, dofNear: 0.4, dofFar: 0.5, ssr: true, ssrStrength: 0.6, bleed: true, bleedStrength: 1.0, shafts: false, shaftStrength: 1.6, shaftDust: 0.4, fstop: 2.8, vignette: 0.28, ca: 0.15, grain: 0.035, sharpen: 0.25, clarity: 0.35, sat: 1.04, contrast: 1.04, bright: 0, temp: 0, tint: 0, smaa: true, refine: true, ambient: true, ambientVol: 0.6, birds: true, birdCount: 7, grass: true, grassHeight: 0.07, grassDensity: 30, grassWeeds: 0, grassFlowers: 0, flare: true, flareStrength: 1, tourFX: false },
    scene: { fog: 0.0028, weather: 'none', dust: false, lensRain: 0.3, storm: 0, gloom: 0.45, snow: 0.6, snowSheen: 0.35, snowRoad: 0.15, snowSeed: 0, interior: true, dim: 1, reach: 1, exterior: 'auto', autoPBR: true, portals: true, portalLight: 1, flip: [false, false, false] },
    cam: { focal: 28, verticals: false, autoRotate: false, quality: 'high', glass: 'fast', lightBudget: 8, plan: false, hsFly: true, projection: 'perspective' },
    ground: 'auto', groundY: 0, // groundY: the ground plane's height, metres (to sit at the building's base)
    section: { on: false, axis: 'y', height: 2.4, x: 0, z: 0, ax: 0, az: 0, flip: false, caps: true, hatched: false }, // ax, az: the Side and Front cuts turned about the vertical, degrees
    plan: { levels: [] },
    npcs: [], // people who give out quests (npc.js) // floor levels for the minimap: [{ name, y, cut }], y = floor height, cut = plan cut above it
  };
}

// Output + lens in one pass: optional chromatic aberration and sharpen in linear HDR, then tone mapping and
// sRGB (same defines as three's OutputPass, which manages them), then grade, vignette and grain in display space.
const GRADE_FRAG = `
  precision highp float;
  uniform sampler2D tDiffuse; uniform vec2 resolution; uniform float time, vignette, ca, grain, sharpen, clarity, saturation, contrast, brightness, temperature, tint;
  uniform vec2 flarePos; uniform float flareVis; uniform float flareNear; uniform float flareStr; uniform vec3 flareCol; uniform float rainLens; uniform float flash;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  varying vec2 vUv;
  float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
  // Lens flare, drawn in display space. Two flares in one, really: a quiet glow for a sun just outside the
  // frame, and - as the disc itself comes into view, which is what flareNear measures - a hard white core,
  // long needle spikes and a chain of coloured reflections off the aperture blades.
  //
  // The ghosts fall along the line from the sun through the middle of the frame, because that is where the
  // light bouncing between lens elements actually lands: each one is the sun imaged again by a different
  // pair of surfaces, so it sits at its own multiple of that line and carries its own tint.
  vec3 ghost(vec2 uv, vec2 asp, float k, float size, vec3 col, float amt, float rim){
    vec2 gp = flarePos + (vec2(0.5) - flarePos) * k;
    float g = length((uv - gp) * asp);
    // No boundary anywhere in this: a gaussian fill with a gentle swelling where the rim would be. A
    // smoothstep, however wide, still ends somewhere, and that end reads as a drawn edge.
    float t = g / size;
    float e = t - 0.80;
    return col * (exp(-t * t * 1.9) * amt + exp(-e * e * 7.0) * rim);
  }
  // The small bright ones are the ones you can see the blades in, so only those pay for the shaping.
  vec3 ghostIris(vec2 uv, vec2 asp, float k, float size, vec3 col, float amt, float rot){
    vec2 gp = flarePos + (vec2(0.5) - flarePos) * k;
    vec2 q = (uv - gp) * asp;
    float g = length(q);
    // A real aperture ghost is a polygon with straight edges, not a flower. This is the distance from the
    // centre out to a seven-sided boundary in the direction being shaded: at a corner it reaches the full
    // size, at the middle of an edge only size * cos(pi/7).
    const float TAU7 = 6.2831853 / 7.0;
    float ang = atan(q.y, q.x) + rot;
    float R = size * cos(TAU7 * 0.5) / cos(mod(ang, TAU7) - TAU7 * 0.5);
    // Kept well short of opaque, and soft all through: a ghost is out of focus, so it has no sharp edge
    // and no hard rim - it is light laid over the picture, not a sticker on it. The blades survive as the
    // shape of the falloff rather than as an outline.
    float t = g / R;
    float e = t - 0.78;
    return col * (exp(-t * t * 1.7) * amt + exp(-e * e * 5.5) * amt * 0.45);
  }
  vec3 lensFlare(vec2 uv){
    vec2 asp = vec2(resolution.x / resolution.y, 1.0);
    vec2 d = (uv - flarePos) * asp; float r = length(d), a = atan(d.y, d.x);
    float near = flareNear;
    // The quiet part, which is all there is while the sun is off the edge of the frame.
    vec3 c = flareCol * (exp(-r * 22.0) * 0.50 + exp(-r * 5.0) * 0.07 + exp(-r * 1.4) * 0.025);
    c += flareCol * exp(-abs(d.y) * 220.0) * exp(-abs(d.x) * 3.0) * (0.07 + 0.22 * near);

    // Core: a small blown-out white centre inside the sun's own colour, so it reads as overexposed rather
    // than merely bright.
    c += vec3(1.0) * exp(-r * 170.0) * 17.0 * near;
    c += flareCol * exp(-r * 72.0) * 3.20 * near;

    // Needles. Sixteen of them, each given its own reach and sharpness from its index, so they do not come
    // out as a tidy asterisk; every fourth is a long one, which is what makes the four-pointed cross read
    // first and the rest fill in behind it.
    const float TAU = 6.2831853;
    float ang = a + 0.19;
    float idx = floor(ang / TAU * 16.0 + 0.5);
    float da = abs(ang - idx * TAU / 16.0);
    float h = fract(sin(idx * 91.7) * 43758.5453);
    float len = mix(0.30, 0.75, h) * (mod(abs(idx), 4.0) < 0.5 ? 1.5 : 0.55);
    // Hairlines, not wedges: the angular falloff has to be steep or the rays read as a cartoon star.
    float thin = mix(11000.0, 34000.0, fract(h * 7.31));
    float needle = exp(-da * da * thin) * exp(-r / max(0.03, len * 0.165));
    c += flareCol * needle * (0.10 + 0.95 * near);
    // A thin bed under them so they sit in the glow instead of floating on it.
    c += flareCol * pow(max(0.0, cos(a * 8.0)), 70.0) * exp(-r * 22.0) * 0.05 * near;

    // Chromatic halo: the iris imaged back onto itself, red a little wider than blue.
    float h1 = r - 0.30, h2 = r - 0.318;
    c += vec3(1.0, 0.55, 0.35) * exp(-h1 * h1 * 700.0) * 0.040;
    c += vec3(0.35, 0.6, 1.0) * exp(-h2 * h2 * 700.0) * 0.040;

    // The chain. Big pale discs first - those are the ones that wash across a corner - then the small
    // saturated ones nearer the middle, which are the ones that carry the colour.
    //
    // Every one of them sits on the line from the sun through the middle of the frame, so a pixel further
    // from that line than the widest of them cannot be inside any, and skips the lot. Most of the picture
    // is off that line, and the pixels that are not sit together on screen, which is the kind of branch a
    // GPU takes cheaply. Measured on the building: it is what keeps this affordable.
    float n2 = 0.25 + 0.75 * near;
    vec2 axis = normalize((vec2(0.5) - flarePos) * asp + vec2(1e-6));
    float perp = abs(d.x * axis.y - d.y * axis.x);
    if (perp < 0.30) {
    c += ghost(uv, asp, 2.05, 0.130, vec3(0.30, 0.55, 1.00), 0.022, 0.016) * n2;
    c += ghost(uv, asp, 2.55, 0.180, vec3(1.00, 0.62, 0.35), 0.018, 0.013) * n2;
    c += ghost(uv, asp, 1.30, 0.066, vec3(0.70, 0.35, 1.00), 0.042, 0.026) * n2;
    c += ghost(uv, asp, 0.55, 0.042, vec3(0.30, 1.00, 0.45), 0.050, 0.032) * n2;
    c += ghostIris(uv, asp, 1.62, 0.036, vec3(1.00, 0.55, 0.12), 0.130, 0.0) * n2;
    c += ghostIris(uv, asp, 2.40, 0.026, vec3(1.00, 0.85, 0.45), 0.140, 1.1) * n2;
    c += ghost(uv, asp, 1.88, 0.021, vec3(0.15, 1.00, 0.70), 0.130, 0.080) * n2;
    c += ghost(uv, asp, 0.88, 0.016, vec3(1.00, 0.20, 0.45), 0.120, 0.075) * n2;
    }
    return c * flareVis * flareStr;
  }
  // Raindrops on the lens (rainLens 0-1), kept small and quiet: three sizes of sharp drops, mostly tiny, round or
  // a little drawn out, some run together in pairs, each forming and drying off in its own time; and a few large,
  // soft, out-of-focus discs (bokeh) of drops too close to the lens to be sharp. lensDrops gives the sharp drop
  // here: its surface slope (xy, length 1 at the edge), how much of it is here (z) and its size on screen (w).
  vec4 lensDrops(vec2 uv){
    vec2 asp = vec2(resolution.x / resolution.y, 1.0);
    vec4 acc = vec4(0.0);
    for (int L = 0; L < 3; L++) {
      float cells = L == 0 ? 28.0 : L == 1 ? 44.0 : 70.0;
      vec2 q = uv * asp * cells + float(L) * 17.3;
      vec2 id = floor(q), f = fract(q) - 0.5;
      float r1 = rnd(id + 0.1), r2 = rnd(id + 2.3), r3 = rnd(id + 5.7), r4 = rnd(id + 9.1);
      float here = step(1.0 - rainLens * (L == 0 ? 0.06 : L == 1 ? 0.07 : 0.08), r2);
      if (here < 0.5) continue;
      float life = fract(time * (0.015 + 0.03 * r3) + r1);
      float fade = smoothstep(0.0, 0.04, life) * (1.0 - smoothstep(0.7, 1.0, life));
      vec2 c = (vec2(r1, r4) - 0.5) * 0.45;
      float size = mix(0.12, 0.3, r3);
      vec2 dd = f - c;
      dd.y *= mix(0.8, 1.35, r4); dd.x *= mix(1.15, 0.85, r4); // round, or drawn out a little either way
      float e = length(dd) / size;
      if (r1 > 0.7 && L < 2) { // two drops run together
        vec2 d2 = (f - c - vec2(0.55, -0.7) * size) / (size * 0.6);
        e = min(e, length(d2) * 0.98);
        if (length(d2) < length(dd) / size) dd = d2 * size;
      }
      float m = (1.0 - smoothstep(0.82, 1.0, e)) * fade;
      if (m > acc.z) acc = vec4(dd / size, m, size / cells);
    }
    return acc;
  }
  // Out-of-focus drops: soft, slightly eight-sided discs that only add a little light, with a faintly brighter rim.
  float lensBokeh(vec2 uv){
    vec2 asp = vec2(resolution.x / resolution.y, 1.0);
    vec2 q = uv * asp * 6.0 + 3.1;
    vec2 id = floor(q), f = fract(q) - 0.5;
    float r1 = rnd(id + 4.4), r2 = rnd(id + 7.2), r3 = rnd(id + 1.9);
    if (r2 < 1.0 - rainLens * 0.28) return 0.0;
    float life = fract(time * (0.01 + 0.015 * r3) + r1);
    float fade = smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.6, 1.0, life));
    vec2 dd = f - (vec2(r1, r3) - 0.5) * 0.4;
    float a = atan(dd.y, dd.x), size = mix(0.12, 0.24, r3);
    float e = length(dd) / size * (1.0 + 0.03 * cos(a * 8.0 + r1 * 6.0)); // the aperture's eight blades
    return ((1.0 - smoothstep(0.88, 1.0, e)) * (0.55 + 0.45 * smoothstep(0.6, 0.97, e))) * fade;
  }
  void main(){
    vec2 d = vUv - 0.5;
    vec4 drop = rainLens > 0.001 ? lensDrops(vUv) : vec4(0.0);
    // Through a drop the view is drawn in from around it, upside down (a small lens).
    vec2 uv = vUv - drop.xy * drop.z * drop.w * 1.6;
    vec4 base = texture2D(tDiffuse, uv);
    vec3 col = base.rgb;
    if (ca > 0.001) { vec2 off = d * ca * 0.01; col.r = texture2D(tDiffuse, uv + off).r; col.b = texture2D(tDiffuse, uv - off).b; }
    if (sharpen > 0.001) {
      vec2 px = 1.0 / resolution;
      vec3 n = texture2D(tDiffuse, vUv + vec2(px.x,0.)).rgb + texture2D(tDiffuse, vUv - vec2(px.x,0.)).rgb
             + texture2D(tDiffuse, vUv + vec2(0.,px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.,px.y)).rgb;
      col = max(col + (col * 4.0 - n) * sharpen * 0.25, 0.0);
    }
    // Clarity: contrast at a wide radius instead of across the whole picture. Global contrast moves every value
    // apart and crushes both ends; this separates only what already differs over several pixels, which is what
    // makes planes, materials and depth read apart rather than washing together. In linear, where col and the
    // taps share a space, and as a ratio so it does not shift with the exposure.
    if (clarity > 0.001) {
      vec2 r = 5.0 / resolution;
      vec3 w = texture2D(tDiffuse, vUv + vec2(r.x, 0.)).rgb + texture2D(tDiffuse, vUv - vec2(r.x, 0.)).rgb
             + texture2D(tDiffuse, vUv + vec2(0., r.y)).rgb + texture2D(tDiffuse, vUv - vec2(0., r.y)).rgb
             + texture2D(tDiffuse, vUv + r * 0.75).rgb + texture2D(tDiffuse, vUv - r * 0.75).rgb
             + texture2D(tDiffuse, vUv + vec2(r.x, -r.y) * 0.75).rgb + texture2D(tDiffuse, vUv - vec2(r.x, -r.y) * 0.75).rgb;
      vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
      float lw = dot(w * 0.125, LUMA), lc = dot(col, LUMA);
      col = max(col * (1.0 + clarity * clamp((lc - lw) / max(lc + lw, 1e-4), -1.0, 1.0)), 0.0);
    }
    // Lightning: for a moment everything is lit by a cold white flash, the sky most of all.
    if (flash > 0.001) col = col * (1.0 + 2.2 * flash) + flash * vec3(0.10, 0.11, 0.14);
    // The flare goes in here, in linear light, before the tone curve - not at the end over the finished
    // picture. Added at the end it could only ever clip: every channel hit 1.0 and stopped, so the core
    // came out as a flat white disc and the ghosts lost their colour against a bright sky. Put in ahead of
    // the curve it can be far brighter than white and still roll off, which is what gives a blown centre
    // with its colour surviving around the edge.
    if (flareVis > 0.002) col += lensFlare(vUv);
    vec4 c = vec4(col, base.a);
    #ifdef LINEAR_TONE_MAPPING
      c.rgb = LinearToneMapping( c.rgb );
    #elif defined( REINHARD_TONE_MAPPING )
      c.rgb = ReinhardToneMapping( c.rgb );
    #elif defined( CINEON_TONE_MAPPING )
      c.rgb = CineonToneMapping( c.rgb );
    #elif defined( ACES_FILMIC_TONE_MAPPING )
      c.rgb = ACESFilmicToneMapping( c.rgb );
    #elif defined( AGX_TONE_MAPPING )
      c.rgb = AgXToneMapping( c.rgb );
    #elif defined( NEUTRAL_TONE_MAPPING )
      c.rgb = NeutralToneMapping( c.rgb );
    #endif
    #ifdef SRGB_TRANSFER
      c = sRGBTransferOETF( c );
    #endif
    col = c.rgb;
    col *= vec3(1.0 + temperature * 0.08, 1.0 - tint * 0.06, 1.0 - temperature * 0.08);
    col = (col - 0.5) * contrast + 0.5 + brightness * 0.1;
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(l), col, saturation);
    if (drop.z > 0.0) {
      // As in a photo of drops on glass: a dark edge (light bent away), a bright crescent low inside (light
      // gathered from above), and a small sharp glint near the top.
      float e = length(drop.xy);
      col *= 1.0 - 0.3 * drop.z * smoothstep(0.6, 0.98, e) * (0.6 + 0.4 * smoothstep(-0.2, 0.6, drop.y));
      col += 0.12 * drop.z * smoothstep(0.2, 0.75, -drop.y) * (1.0 - smoothstep(0.75, 0.95, e));
      col += 0.3 * drop.z * smoothstep(0.2, 0.0, length(drop.xy - vec2(-0.3, 0.45)));
    }
    if (rainLens > 0.001) { float bk = lensBokeh(vUv); if (bk > 0.0) col += (0.04 + 0.08 * col) * bk + vec3(0.0, 0.003, 0.009) * bk; }
    float v = 1.0 - smoothstep(0.35, 0.95, length(d * vec2(resolution.x / resolution.y, 1.0)) * 0.9);
    col *= mix(1.0, v, vignette);
    col += (rnd(vUv * resolution + fract(time) * 97.0) - 0.5) * grain;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
  }`;
function gradePass(shared) {
  const p = new OutputPass();
  if (shared) { p.uniforms = shared; p.material.uniforms = shared; }
  else Object.assign(p.uniforms, THREE.UniformsUtils.clone(LensShader.uniforms), { toneMappingExposure: p.uniforms.toneMappingExposure, tDiffuse: p.uniforms.tDiffuse });
  p.material.fragmentShader = GRADE_FRAG;
  p.material.needsUpdate = true;
  return p;
}

const LensShader = {
  uniforms: {
    tDiffuse: { value: null }, resolution: { value: new THREE.Vector2(1, 1) }, time: { value: 0 },
    vignette: { value: 0.3 }, ca: { value: 0.2 }, grain: { value: 0.04 }, sharpen: { value: 0.2 }, clarity: { value: 0.35 },
    saturation: { value: 1 }, contrast: { value: 1 }, brightness: { value: 0 }, temperature: { value: 0 }, tint: { value: 0 },
    flarePos: { value: new THREE.Vector2(0.5, 0.5) }, flareVis: { value: 0 }, flareNear: { value: 0 }, flareStr: { value: 1 }, flareCol: { value: new THREE.Color(1, 0.95, 0.85) }, rainLens: { value: 0 }, flash: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 resolution; uniform float time, vignette, ca, grain, sharpen, saturation, contrast, brightness, temperature, tint;
    varying vec2 vUv;
    float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5;
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;
      if (ca > 0.001) {
        vec2 off = d * ca * 0.01;
        col.r = texture2D(tDiffuse, vUv + off).r;
        col.b = texture2D(tDiffuse, vUv - off).b;
      }
      if (sharpen > 0.001) {
        vec2 px = 1.0 / resolution;
        vec3 n = texture2D(tDiffuse, vUv + vec2(px.x,0.)).rgb + texture2D(tDiffuse, vUv - vec2(px.x,0.)).rgb
               + texture2D(tDiffuse, vUv + vec2(0.,px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.,px.y)).rgb;
        col += (col * 4.0 - n) * sharpen * 0.3;
      }
      col *= vec3(1.0 + temperature * 0.08, 1.0 - tint * 0.06, 1.0 - temperature * 0.08);
      col = (col - 0.5) * contrast + 0.5 + brightness * 0.1;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, saturation);
      // No tone curve in this variant - the picture reaching it is already display-referred - so the flare
      // gets a curve of its own rather than clipping.
      if (flareVis > 0.002) { vec3 f = lensFlare(vUv); col += f / (1.0 + f * 0.7); }
    float v = 1.0 - smoothstep(0.35, 0.95, length(d * vec2(resolution.x / resolution.y, 1.0)) * 0.9);
      col *= mix(1.0, v, vignette);
      col += (rnd(vUv * resolution + fract(time) * 97.0) - 0.5) * grain;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
    }`,
};

// Preetham sky with switchable sun disc, overcast and night glow.
function skyMaterial() {
  const sh = Sky.SkyShader;
  let frag = `uniform float sunDisk; uniform float overcast; uniform float skyIntensity; uniform vec3 nightColor;
  uniform float cloudCover; uniform vec3 cloudLight; uniform vec3 cloudShade; uniform vec2 cloudOffset;
  float cH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
  float cN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( cH( i ), cH( i + vec2( 1.0, 0.0 ) ), u.x ), mix( cH( i + vec2( 0.0, 1.0 ) ), cH( i + vec2( 1.0, 1.0 ) ), u.x ), u.y ); }
  float cF( vec2 p ) { float a = 0.5, s = 0.0; for ( int i = 0; i < 6; i ++ ) { s += a * cN( p ); p = p * 2.03 + vec2( 17.1, 9.2 ); a *= 0.5; } return s; }
` + sh.fragmentShader;
  frag = frag.replace('vec3 direction = normalize( vWorldPosition - cameraPosition );', 'vec3 direction = normalize( vWorldPosition - cameraPosition ); direction.y = max( direction.y, 0.0 ); direction = normalize( direction );');
  frag = frag.replace('L0 += ( vSunE * 19000.0 * Fex ) * sundisk;', 'L0 += ( vSunE * 19000.0 * Fex ) * sundisk * sunDisk * ( 1.0 - overcast );');
  frag = frag.replace('gl_FragColor = vec4( retColor, 1.0 );', `
    // Clouds: fbm on a sky plane, lit from the sun side. Evaluated only when the sky is baked, never per frame.
    if ( cloudCover > 0.001 ) {
      vec2 cuv = direction.xz / ( direction.y + 0.09 ) * 1.4 + cloudOffset;
      float n = cF( cuv ), n2 = cF( cuv * 1.9 + vec2( 3.7, 1.3 ) );
      float th = mix( 0.66, 0.3, cloudCover );
      float dens = smoothstep( th, th + 0.2, n ) * smoothstep( 0.0, 0.14, direction.y );
      float thick = smoothstep( th, th + 0.45, n * 0.75 + n2 * 0.25 );
      float fwd = pow( max( dot( direction, vSunDirection ), 0.0 ), 6.0 );
      vec3 cc = mix( cloudLight, cloudShade, thick ) + cloudLight * fwd * 0.7 * ( 1.0 - thick );
      retColor = mix( retColor, cc, dens * min( 1.0, 0.45 + cloudCover ) );
    }
    float lum = dot( retColor, vec3( 0.3, 0.59, 0.11 ) );
    retColor = mix( retColor, vec3( lum * 0.95, lum, lum * 1.04 ), overcast );
    vec3 night = nightColor * ( 0.35 + 0.65 * clamp( 1.0 - abs( direction.y ), 0.0, 1.0 ) );
    gl_FragColor = vec4( retColor * skyIntensity + night, 1.0 );`);
  return new THREE.ShaderMaterial({
    name: 'Sky', side: THREE.BackSide, depthWrite: false,
    uniforms: { ...THREE.UniformsUtils.clone(sh.uniforms), sunDisk: { value: 1 }, overcast: { value: 0 }, skyIntensity: { value: 0.25 }, nightColor: { value: new THREE.Color(0, 0, 0) },
      cloudCover: { value: 0 }, cloudLight: { value: new THREE.Color(1, 1, 1) }, cloudShade: { value: new THREE.Color(0.5, 0.5, 0.5) }, cloudOffset: { value: new THREE.Vector2() } },
    vertexShader: sh.vertexShader, fragmentShader: frag,
  });
}

export function kelvinToColor(k, target = new THREE.Color()) {
  const t = k / 100; let r, g, b;
  if (t <= 66) { r = 255; g = 99.4708025861 * Math.log(t) - 161.1195681661; b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307; }
  else { r = 329.698727446 * Math.pow(t - 60, -0.1332047592); g = 288.1221695283 * Math.pow(t - 60, -0.0755148492); b = 255; }
  const c = (x) => Math.min(255, Math.max(0, x)) / 255;
  return target.setRGB(c(r), c(g), c(b), THREE.SRGBColorSpace);
}

export function solarPosition(day, hour, latDeg) {
  const d2r = Math.PI / 180;
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (day + 10)) * d2r;
  const H = (hour - 12) * 15 * d2r, phi = latDeg * d2r;
  const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  let cosAz = (Math.sin(decl) - sinEl * Math.sin(phi)) / (Math.cos(el) * Math.cos(phi) || 1e-6);
  cosAz = Math.max(-1, Math.min(1, cosAz));
  let az = Math.acos(cosAz); if (H > 0) az = 2 * Math.PI - az;
  return { el, az };
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Scene pass with its own multisampled target. three's RenderPass would force MSAA onto both ping-pong buffers
// of the composer, so every later full-screen pass paid for a multisample resolve. Here only the scene draw is
// multisampled, resolved once, and post passes run on plain buffers.
// ---------- Sun shadows softening with distance (contact-hardening, PCSS) ----------
// The sun is a disc about half a degree across, so a shadow's soft edge widens with the distance from what casts
// it: sharp where a post meets the ground, soft at the far end of a beam of light through a window or down a
// well. A light whose shadow radius is negative gets this (−radius = how much wider the edge grows per unit of
// shadow-map depth, in shadow-map widths); others keep three's usual filter. Each point looks for what shades it
// in the shadow map (16 samples), takes their average distance, and filters over the matching width (16 more),
// with the sample pattern turned per pixel so the edge is fine grain rather than bands.
{
  const C = THREE.ShaderChunk, head = 'float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {';
  if (C.shadowmap_pars_fragment.includes(head) && C.shadowmap_pars_fragment.includes('shadowCoord.z += shadowBias;')) {
    C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace(head, `const vec2 EX_PD[ 16 ] = vec2[](
		vec2( -0.94201624, -0.39906216 ), vec2( 0.94558609, -0.76890725 ), vec2( -0.09418410, -0.92938870 ), vec2( 0.34495938, 0.29387760 ),
		vec2( -0.91588581, 0.45771432 ), vec2( -0.81544232, -0.87912464 ), vec2( -0.38277543, 0.27676845 ), vec2( 0.97484398, 0.75648379 ),
		vec2( 0.44323325, -0.97511554 ), vec2( 0.53742981, -0.47373420 ), vec2( -0.26496911, -0.41893023 ), vec2( 0.79197514, 0.19090188 ),
		vec2( -0.24188840, 0.99706507 ), vec2( -0.81409955, 0.91437590 ), vec2( 0.19984126, 0.78641367 ), vec2( 0.14383161, -0.14100790 ) );
	float exPcss( sampler2D map, vec2 size, float k, vec4 sc ) {
		float texel = 1.0 / size.x;
		float a = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		mat2 R = mat2( cos( a ), sin( a ), - sin( a ), cos( a ) );
		float search = clamp( k * 0.12, 2.0 * texel, 48.0 * texel );
		float zb = 0.0, nb = 0.0;
		for ( int i = 0; i < 16; i ++ ) {
			float d = unpackRGBAToDepth( texture2D( map, sc.xy + R * EX_PD[ i ] * search ) );
			if ( d < sc.z ) { zb += d; nb += 1.0; }
		}
		if ( nb < 0.5 ) return 1.0;
		float pen = clamp( ( sc.z - zb / nb ) * k, texel, 48.0 * texel );
		float lit = 0.0;
		for ( int i = 0; i < 16; i ++ ) lit += texture2DCompare( map, sc.xy + R * EX_PD[ i ] * pen, sc.z );
		return lit / 16.0;
	}
	` + head).replace('shadowCoord.z += shadowBias;', `shadowCoord.z += shadowBias;
		if ( shadowRadius < 0.0 ) {
			if ( shadowCoord.x < 0.0 || shadowCoord.x > 1.0 || shadowCoord.y < 0.0 || shadowCoord.y > 1.0 || shadowCoord.z > 1.0 ) return 1.0;
			return mix( 1.0, exPcss( shadowMap, shadowMapSize, - shadowRadius, shadowCoord ), shadowIntensity );
		}`);
  }
}

// ---------- Light shafts ----------
// Sunlight seen in the air (dust, haze): for each pixel, steps from the camera towards the surface it sees (up to
// 70 m) and counts how much of the way is in sunlight, from the sun's shadow map, so a beam through a window or
// down a stairwell shows as a shaft, sharp where it enters and widening where the shadows soften. Brighter looking
// towards the sun (forward scattering). Worked out at half size and added onto the picture before tone mapping.
const SHAFT_FRAG = `
uniform sampler2D tDepth; uniform sampler2D tShadow; uniform mat4 shadowMatrix; uniform mat4 projInv; uniform mat4 camWorld;
uniform vec3 sunDir; uniform vec3 sunCol; uniform float density; uniform float maxDist; uniform float frame; uniform float hasShadow;
varying vec2 vUv;
#include <packing>
void main(){
  float d = texture2D(tDepth, vUv).x;
  vec4 vp = projInv * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); vp /= vp.w;
  vec3 ro = camWorld[3].xyz, wp = (camWorld * vec4(vp.xyz, 1.0)).xyz;
  vec3 rd = normalize(wp - ro);
  float L = d >= 0.9999 ? maxDist : min(length(wp - ro), maxDist);
  const int N = 28;
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy + frame * 5.588238, vec2(0.06711056, 0.00583715))));
  float stp = L / float(N), lit = 0.0;
  for (int i = 0; i < N; i++) {
    vec3 p = ro + rd * (float(i) + j) * stp;
    float s = 1.0;
    if (hasShadow > 0.5) {
      vec4 sc = shadowMatrix * vec4(p, 1.0); sc.xyz /= sc.w;
      if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) s = step(sc.z - 0.0006, unpackRGBAToDepth(texture2D(tShadow, sc.xy)));
    }
    lit += s;
  }
  float mu = dot(rd, sunDir), g = 0.6;
  float phase = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * mu, 1.5)) + 0.04;
  // Where the whole way is in sunlight (out in the open) it would only be an even haze: kept to a little of that,
  // so it is the beams, light against shade, that show.
  float f = lit / float(N);
  gl_FragColor = vec4(sunCol * phase * (1.0 - exp(-density * L * f)) * mix(1.0, 1.0 - f, 0.85) * 2.0, 1.0);
}`;
class ShaftPass extends Pass {
  constructor(viewer) {
    super();
    this.v = viewer; this.needsSwap = true; this.frame = 0;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const vs = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    this.march = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: SHAFT_FRAG, depthTest: false, depthWrite: false, uniforms: {
      tDepth: { value: null }, tShadow: { value: null }, shadowMatrix: { value: new THREE.Matrix4() }, projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() },
      sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() }, density: { value: 0.02 }, maxDist: { value: 70 }, frame: { value: 0 }, hasShadow: { value: 0 } } });
    this.comp = new THREE.ShaderMaterial({ vertexShader: vs, depthTest: false, depthWrite: false, uniforms: { tDiffuse: { value: null }, tShaft: { value: null } },
      fragmentShader: 'uniform sampler2D tDiffuse; uniform sampler2D tShaft; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = vec4(c.rgb + texture2D(tShaft, vUv).rgb, c.a); }' });
    this.qm = new FullScreenQuad(this.march); this.qc = new FullScreenQuad(this.comp);
  }
  setSize(w, h) { this.rt.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); }
  render(r, write, read) {
    const v = this.v, u = this.march.uniforms, cam = v.camera, sun = v.sun, F = v.S.fx;
    u.tDepth.value = v.renderPass.rt.depthTexture;
    const map = sun.castShadow && sun.shadow.map ? sun.shadow.map.texture : null;
    u.tShadow.value = map; u.hasShadow.value = map ? 1 : 0;
    u.shadowMatrix.value.copy(sun.shadow.matrix);
    u.projInv.value.copy(cam.projectionMatrixInverse); u.camWorld.value.copy(cam.matrixWorld);
    u.sunDir.value.copy(sun.position).sub(sun.target.position).normalize();
    u.sunCol.value.copy(sun.color).multiplyScalar(sun.intensity * (1 - 0.85 * (v.S.sun.cloud || 0)) * (F.shaftStrength ?? 1.6));
    u.density.value = 0.004 + 0.05 * (F.shaftDust ?? 0.4);
    u.frame.value = (this.frame = (this.frame + 1) % 64);
    r.setRenderTarget(this.rt); this.qm.render(r);
    this.comp.uniforms.tDiffuse.value = read.texture; this.comp.uniforms.tShaft.value = this.rt.texture;
    r.setRenderTarget(this.renderToScreen ? null : write); this.qc.render(r);
  }
  dispose() { this.rt.dispose(); this.march.dispose(); this.comp.dispose(); this.qm.dispose(); this.qc.dispose(); }
}

/* Screen-space reflections.

   What this does and does not do should be said plainly, because it is not the full feature. There is no normal
   or roughness buffer in this renderer - the scene is drawn straight to colour - so a reflection pass has only
   the depth picture to work from. Normals are therefore reconstructed from depth, and because nothing says which
   materials are polished, the pass is restricted to surfaces lying flat: floors, counters, water, the top of a
   slab. That is where a reflection does the most for an interior anyway, and it is the one guess that cannot be
   badly wrong. Walls, glass and curved metal keep the environment-map reflection they already had; this adds the
   thing an environment map cannot give, which is the room reflecting itself.

   Marched in view space and projected per step, half resolution, High quality only.
*/
const SSR_FRAG = `
uniform sampler2D tDepth; uniform sampler2D tColor; uniform sampler2D tGb;
uniform mat4 proj; uniform mat4 projInv;
uniform vec3 upView; uniform vec2 res;
uniform float strength; uniform float maxDist; uniform float thickness; uniform float frame;
varying vec2 vUv;
vec3 vpos(vec2 uv, float d){ vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
float dep(vec2 uv){ return texture2D(tDepth, uv).x; }
void main(){
  float d = dep(vUv);
  if (d >= 0.9999) { gl_FragColor = vec4(0.0); return; }
  vec3 p = vpos(vUv, d);
  // The reflection buffer says both things that matter: which way the surface faces, and how mirror-like it
  // is. Nothing is guessed from the shape of the depth picture any more - a polished wall reflects, matt
  // plaster does not, and each material's own dial scales it.
  vec4 gb = texture2D(tGb, vUv);
  float mirror = gb.a;
  if (mirror < 0.02) { gl_FragColor = vec4(0.0); return; }
  vec3 n = normalize(gb.rgb * 2.0 - 1.0);
  if (dot(n, p) > 0.0) n = -n;
  vec3 v = normalize(p), rd = reflect(v, n);
  const int N = 24;
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy + frame * 5.588238, vec2(0.06711056, 0.00583715))));
  float stp = maxDist / float(N), hit = -1.0;
  vec2 huv = vec2(0.0);
  vec3 o = p + n * max(0.01, -p.z * 0.004);               // off the surface, by more the further away it is
  for (int i = 0; i < N; i++) {
    float t = (float(i) + j) * stp;
    vec3 s = o + rd * t;
    if (s.z > -0.05) break;                                // level with or behind the camera
    vec4 cp = proj * vec4(s, 1.0);
    vec2 su = cp.xy / cp.w * 0.5 + 0.5;
    if (su.x < 0.0 || su.x > 1.0 || su.y < 0.0 || su.y > 1.0) break;
    float sd = dep(su);
    if (sd >= 0.9999) continue;
    float sz = vpos(su, sd).z;
    // A hit is the ray having gone behind something: the scene is nearer the camera than the ray, but not so
    // much nearer that what is being read is a surface the ray passed long before.
    if (sz > s.z && sz - s.z < thickness + stp) { hit = t; huv = su; break; }
  }
  if (hit < 0.0) { gl_FragColor = vec4(0.0); return; }
  // How much of it to trust: most at a grazing angle, less the further the ray ran, and less the closer it
  // finished to the edge of the picture, where there is no more scene that could have been reflected.
  float fres = mix(0.15, 1.0, pow(1.0 - max(0.0, dot(-v, n)), 3.0));
  vec2 e = min(huv, 1.0 - huv);
  float w = strength * mirror * fres * smoothstep(0.0, 0.14, min(e.x, e.y))
          * (1.0 - smoothstep(maxDist * 0.45, maxDist, hit));
  gl_FragColor = vec4(texture2D(tColor, huv).rgb, min(0.75, w));
}`;

class SsrPass extends Pass {
  constructor(viewer) {
    super();
    this.v = viewer; this.needsSwap = true; this.frame = 0;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const vs = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    this.march = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: SSR_FRAG, depthTest: false, depthWrite: false, uniforms: {
      tDepth: { value: null }, tColor: { value: null }, tGb: { value: null },
      proj: { value: new THREE.Matrix4() }, projInv: { value: new THREE.Matrix4() },
      res: { value: new THREE.Vector2(1, 1) },
      strength: { value: 0.6 }, maxDist: { value: 40 }, thickness: { value: 0.5 }, frame: { value: 0 } } });
    // Laid over the picture rather than added to it: a reflection is light the surface returns instead of its
    // own colour, so adding it would only make every polished floor brighter.
    this.comp = new THREE.ShaderMaterial({ vertexShader: vs, depthTest: false, depthWrite: false,
      uniforms: { tDiffuse: { value: null }, tSsr: { value: null }, texel: { value: new THREE.Vector2() }, soften: { value: 1 } },
      fragmentShader: `uniform sampler2D tDiffuse; uniform sampler2D tSsr; uniform vec2 texel; uniform float soften; varying vec2 vUv;
        void main(){
          vec4 c = texture2D(tDiffuse, vUv);
          vec4 s = texture2D(tSsr, vUv);
          // When the still frame is averaging samples this is left sharp, because the averaging does the work.
          // When it is not - walking, or anything in the scene moving - the dither has nothing to cancel it, so
          // it is smoothed here instead. A reflection is low-frequency; blurring it costs nothing it needs.
          if (soften > 0.5) {
            vec4 a = vec4(0.0);
            for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
              a += texture2D(tSsr, vUv + vec2(float(x), float(y)) * texel * 1.5);
            s = a / 9.0;
          }
          gl_FragColor = vec4(mix(c.rgb, s.rgb, s.a), c.a);
        }` });
    this.qm = new FullScreenQuad(this.march); this.qc = new FullScreenQuad(this.comp);
  }
  setSize(w, h) {
    const x = Math.max(1, w >> 1), y = Math.max(1, h >> 1);
    this.rt.setSize(x, y); this.march.uniforms.res.value.set(x, y);
    this.comp.uniforms.texel.value.set(1 / x, 1 / y);
  }
  render(r, write, read) {
    const v = this.v, u = this.march.uniforms, cam = v.camera;
    u.tDepth.value = v.renderPass.rt.depthTexture;
    u.tColor.value = read.texture;
    // Only when the occlusion pass ran this frame: otherwise the buffer holds whatever it last drew.
    u.tGb.value = v.reflectBuf.rt.texture;
    u.proj.value.copy(cam.projectionMatrix); u.projInv.value.copy(cam.projectionMatrixInverse);
    // How far a ray may run, and how thick a surface is taken to be, both read off the model: a reflection that
    // carries 20 m across a plaza is a smear across a bathroom.
    const b = v.coreBounds || v.bounds;
    const far = THREE.MathUtils.clamp((b ? b.min.distanceTo(b.max) : 60) * 0.5, 3, 160);
    u.maxDist.value = far; u.thickness.value = far * 0.02;
    u.strength.value = v.S.fx.ssrStrength ?? 0.6;
    // Move the dither only when the still frame will average it; otherwise hold it still so it cannot crawl.
    const conv = v.accumOk();
    u.frame.value = conv ? (this.frame = (this.frame + 1) % 64) : 0;
    this.comp.uniforms.soften.value = conv ? 0 : 1;
    r.setRenderTarget(this.rt); this.qm.render(r);
    this.comp.uniforms.tDiffuse.value = read.texture; this.comp.uniforms.tSsr.value = this.rt.texture;
    r.setRenderTarget(this.renderToScreen ? null : write); this.qc.render(r);
  }
  dispose() { this.rt.dispose(); this.march.dispose(); this.comp.dispose(); this.qm.dispose(); this.qc.dispose(); }
}

/* Progressive refinement.

   A still frame has no frame-rate budget: nobody counts frames on a picture that is not moving. So once the
   camera stops, the same view is drawn again and again with the sampling moved a little each time, and the
   results are averaged. That is how an offline renderer gets its quality - many samples - and the only
   difference here is that the samples are spread over the second after you stop rather than squeezed into a
   sixtieth of one. Navigation is not touched: none of this runs while anything moves, so it costs nothing where
   frames are actually being counted.

   What varies between samples: the camera is jittered inside the pixel, which resolves an edge better than any
   single-frame anti-aliasing can, and the noise in the reflection and light-shaft marches moves, so both
   converge clean instead of settling on one dither pattern.

   Averaged in linear light, before grading and tone mapping, so what is averaged is radiance rather than
   display values - the same reason an offline renderer grades the result and not each sample.
*/
// Straight up, and four leaning off the vertical: a ceiling answers all five, a gap between beams or an open
// side answers some, open sky answers none.
const _v3a = new THREE.Vector3(), _nm3 = new THREE.Matrix3();
const INSIDE_RAYS = [
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0.45, 1, 0).normalize(),
  new THREE.Vector3(-0.45, 1, 0).normalize(),
  new THREE.Vector3(0, 1, 0.45).normalize(),
  new THREE.Vector3(0, 1, -0.45).normalize(),
];

const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

class AccumPass extends Pass {
  constructor() {
    super();
    this.needsSwap = true; this.n = 0; this.want = 0;
    // Full float, not half: the running sum of fifty samples sits near fifty, where a half float's steps are
    // coarse enough to band a smooth wall.
    this.acc = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false, stencilBuffer: false });
    this.cc = new THREE.Color();
    const vs = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    this.add = new THREE.ShaderMaterial({ vertexShader: vs, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { tDiffuse: { value: null } },
      fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb, 1.0); }' });
    this.resolve = new THREE.ShaderMaterial({ vertexShader: vs, depthTest: false, depthWrite: false,
      uniforms: { tAcc: { value: this.acc.texture }, inv: { value: 1 } },
      fragmentShader: 'uniform sampler2D tAcc; uniform float inv; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tAcc, vUv).rgb * inv, 1.0); }' });
    this.qa = new FullScreenQuad(this.add); this.qr = new FullScreenQuad(this.resolve);
  }
  setSize(w, h) { this.acc.setSize(Math.max(1, w), Math.max(1, h)); this.reset(); }
  reset() { this.n = 0; }
  get done() { return this.n >= this.want; }
  render(r, write, read) {
    // Done gathering: show the mean again rather than stand aside, which would put one raw sample back on screen.
    if (this.done) { r.setRenderTarget(this.renderToScreen ? null : write); this.qr.render(r); return; }
    this.add.uniforms.tDiffuse.value = read.texture;
    r.setRenderTarget(this.acc);
    // Drawing the quad would otherwise clear the target first, which empties the sum every time a sample is
    // added to it: the picture came out at a forty-eighth of its brightness until this was turned off.
    const auto = r.autoClear; r.autoClear = false;
    if (this.n === 0) {
      const c = r.getClearColor(this.cc).clone(), a = r.getClearAlpha();
      r.setClearColor(0x000000, 0); r.clear(true, false, false); r.setClearColor(c, a);
    }
    this.qa.render(r);                                  // one more sample added into the running sum
    r.autoClear = auto;
    this.resolve.uniforms.inv.value = 1 / ++this.n;     // and the mean of what is there so far goes on
    r.setRenderTarget(this.renderToScreen ? null : write);
    this.qr.render(r);
  }
  dispose() { this.acc.dispose(); this.add.dispose(); this.resolve.dispose(); this.qa.dispose(); this.qr.dispose(); }
}

/* The reflection buffer: which surfaces reflect, how much, and which way they face.

   Until now the reflections had to guess. With no record of how polished a surface is, the only safe guess was
   "flat and facing up" - floors, counters, water - because those are both the likeliest to be polished and the
   place a reflection does the most. That is not how screen-space reflection is meant to work: three.js's own
   pass takes an explicit list of objects instead, and the established community implementation renders
   roughness into a buffer and reflects whatever is smooth enough, whichever way it faces. The second is right,
   and this is that buffer.

   RGB holds the view-space normal; alpha holds how mirror-like the surface is - (1 - roughness) cubed, times
   the material's own `reflect` value, which has existed in the material system all along and until now only
   affected environment reflections. So a polished wall reflects, a tilted counter reflects correctly, and any
   one material can be turned up or down on its own.

   What keeps it cheap is drawing almost nothing. Most of a building is brick, plaster and carpet, none of which
   reflects, so only materials that pass the smoothness test are drawn - on the test building a small fraction
   of its 745,000 triangles. Everything else keeps the cleared value, which reads as "does not reflect".
*/
const GB_VERT = `
varying vec3 vN;
void main() {
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const GB_FRAG = `
uniform float mirror;
varying vec3 vN;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  gl_FragColor = vec4(n * 0.5 + 0.5, mirror);
}`;

class ReflectBuffer {
  constructor(viewer) {
    this.v = viewer;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: true });
    this.rt.texture.minFilter = this.rt.texture.magFilter = THREE.LinearFilter;
    this.mats = new Map();                  // quantised mirror value -> material: a scene needs very few
    this.list = [];
    this.dirty = true;
    this.clearCol = new THREE.Color(0.5, 0.5, 1);
    this.keepCol = new THREE.Color();
    this.vis = new Set();
    this.was = [];
  }
  setSize(w, h) { this.rt.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); }

  // How mirror-like a material is. Rough surfaces scatter a reflection into nothing worth tracing, so the
  // curve falls away quickly; `reflect` is the per-material dial.
  static mirrorOf(m) {
    if (!m || m.visible === false || !m.isMeshStandardMaterial) return 0;
    // See-through materials are skipped: the depth buffer at a glass pixel holds whatever is behind it, so a
    // reflection worked out there would be of the wrong surface.
    if (m.transmission > 0 || m.userData.glass || m.userData.fastGlass || (m.transparent && m.opacity < 0.95)) return 0;
    const rough = THREE.MathUtils.clamp(m.roughness ?? 1, 0, 1);
    // Two dials, because they are two different things: how much sky the surface reflects, and how much of the
    // room it mirrors back. The first already exists and still counts here, since a surface told to reflect
    // nothing should not mirror either; the second is this pass's own.
    const ex = m.userData.ex;
    const env = THREE.MathUtils.clamp(ex?.reflect ?? 1, 0, 3);
    const dial = THREE.MathUtils.clamp(ex?.ssr ?? 1, 0, 3);
    return THREE.MathUtils.clamp(Math.pow(1 - rough, 3) * Math.min(1, env) * dial, 0, 1);
  }
  matFor(mirror, side) {
    const q = Math.round(mirror * 31) / 31, key = q + '|' + side;
    let m = this.mats.get(key);
    if (!m) m = this.mats.set(key, new THREE.ShaderMaterial({
      vertexShader: GB_VERT, fragmentShader: GB_FRAG, side, uniforms: { mirror: { value: q } } })).get(key);
    return m;
  }
  // Rebuilt when the model or its materials change, not every frame.
  build() {
    this.list.length = 0;
    const take = (o) => {
      if (!o.isMesh || o.isSkinnedMesh || !o.geometry?.attributes?.normal) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      let best = 0;
      for (const m of mats) best = Math.max(best, ReflectBuffer.mirrorOf(m));
      if (best > 0.04) this.list.push({ o, mirror: best, side: (Array.isArray(o.material) ? o.material[0] : o.material).side });
    };
    this.v.model?.traverse(take);
    if (this.v.groundMesh) take(this.v.groundMesh);
    this.dirty = false;
  }
  render(r) {
    if (this.dirty) this.build();
    const v = this.v;
    if (!this.list.length) {                 // nothing reflects: just clear, so the pass reads all zeroes
      const prev0 = r.getRenderTarget();
      r.getClearColor(this.keepCol); const keepA0 = r.getClearAlpha();
      r.setRenderTarget(this.rt); r.setClearColor(this.clearCol, 0); r.clear(true, true, false);
      r.setClearColor(this.keepCol, keepA0);
      r.setRenderTarget(prev0);
      return;
    }
    const prev = r.getRenderTarget();
    // Hide every drawable, show just the candidates with their buffer material, draw once. A candidate inside
    // a hidden group stays hidden, because three walks the parents too.
    this.was.length = 0;
    v.scene.traverse((o) => {
      if (o.isMesh || o.isPoints || o.isLine || o.isSprite) { this.was.push(o, o.visible); o.visible = false; }
    });
    const vis = this.vis; vis.clear();
    for (let i = 0; i < this.was.length; i += 2) if (this.was[i + 1]) vis.add(this.was[i]);
    // The clear colour is the renderer's, not ours: put back whatever the main render was using, or the next
    // frame clears to flat-normal blue. Same for the sky - drawing it here only costs fill, since the pass
    // ignores every pixel at sky depth anyway.
    r.getClearColor(this.keepCol); const keepA = r.getClearAlpha();
    const bg = v.scene.background; v.scene.background = null;
    const auto = r.autoClear; r.autoClear = false;
    r.setRenderTarget(this.rt);
    r.setClearColor(this.clearCol, 0);
    r.clear(true, true, false);
    // The avatar (and other figures that are not part of the building) must win the depth test here,
    // or the floor's reflection is painted over them. The mirrors themselves are not drawn in this pass:
    // a second draw of the floor at a slightly different depth is what made it flicker, and drawing the
    // whole building again is the cost this avoids.
    const mirrors = this.mirrorSet || (this.mirrorSet = new Set());
    mirrors.clear();
    for (const e of this.list) mirrors.add(e.o);
    const model = v.model;
    const depthMat = this.depthMat || (this.depthMat = new THREE.MeshDepthMaterial({ colorWrite: false }));
    const occluded = [];
    for (const o of vis) {
      if (!o.isMesh || !o.geometry || mirrors.has(o)) continue;
      if (model && !o.isSkinnedMesh) {
        let under = false;
        for (let p = o.parent; p; p = p.parent) if (p === model) { under = true; break; }
        if (under) continue;
      }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some((m) => !m || m.depthWrite === false)) continue;
      if (mats.some((m) => m.transmission > 0 || m.userData?.glass || m.userData?.fastGlass || (m.transparent && m.opacity < 0.95 && !(m.alphaTest > 0)))) continue;
      o.visible = true;
      occluded.push(o, o.material);
      o.material = depthMat;
    }
    if (occluded.length) r.render(v.scene, v.camera);
    for (let i = 0; i < occluded.length; i += 2) { occluded[i].material = occluded[i + 1]; occluded[i].visible = false; }
    const swapped = [];
    for (const e of this.list) {
      if (!vis.has(e.o)) continue;
      e.o.visible = true;
      swapped.push(e.o, e.o.material);
      e.o.material = this.matFor(e.mirror, e.side);
    }
    r.render(v.scene, v.camera);
    r.autoClear = auto;
    v.scene.background = bg;
    r.setClearColor(this.keepCol, keepA);
    for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1];
    for (let i = 0; i < this.was.length; i += 2) this.was[i].visible = this.was[i + 1];
    r.setRenderTarget(prev);
  }
  dispose() { this.rt.dispose(); this.depthMat?.dispose(); for (const m of this.mats.values()) m.dispose(); this.mats.clear(); }
}

class ScenePass extends Pass {
  constructor(scene, camera, samples = 4) {
    super();
    this.scene = scene; this.camera = camera; this.overrideMaterial = null; this.needsSwap = false;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples });
    this.wantDepth = false; // set for the light shafts: the scene is then always drawn into rt, with a depth picture
    this.copy = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms), vertexShader: CopyShader.vertexShader, fragmentShader: CopyShader.fragmentShader, blending: THREE.NoBlending, depthTest: false, depthWrite: false });
    this.quad = new FullScreenQuad(this.copy);
  }
  setSamples(n) { if (this.rt.samples !== n) { this.rt.samples = n; this.rt.dispose(); } }
  setSize(w, h) { this.rt.setSize(w, h); }
  render(renderer, writeBuffer, readBuffer) {
    const old = this.scene.overrideMaterial;
    if (this.overrideMaterial) this.scene.overrideMaterial = this.overrideMaterial;
    const out = this.renderToScreen ? null : readBuffer;
    if (this.wantDepth && !this.rt.depthTexture) { this.rt.depthTexture = new THREE.DepthTexture(this.rt.width, this.rt.height); this.rt.dispose(); }
    if (this.rt.samples === 0 && !this.wantDepth) { renderer.setRenderTarget(out); renderer.render(this.scene, this.camera); }
    else {
      renderer.setRenderTarget(this.rt); renderer.render(this.scene, this.camera);
      this.copy.uniforms.tDiffuse.value = this.rt.texture;
      renderer.setRenderTarget(out); this.quad.render(renderer);
    }
    this.scene.overrideMaterial = old;
  }
  dispose() { this.rt.dispose(); this.copy.dispose(); this.quad.dispose(); }
}

// Cheap sky: samples a cube map baked from the Preetham model whenever the sun changes,
// instead of evaluating the full scattering model for every sky pixel every frame.
function skyCubeMaterial() {
  return new THREE.ShaderMaterial({
    name: 'SkyCube', side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { tCube: { value: null } },
    vertexShader: `varying vec3 vDir; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vDir = wp.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * wp; gl_Position.z = gl_Position.w; }`,
    fragmentShader: `uniform samplerCube tCube; varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir); gl_FragColor = vec4(textureCube(tCube, d).rgb, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
}

const isSeeThrough = (m) => m && (m.transmission > 0 || (m.transparent && m.opacity < 0.95) || m.userData?.glass || m.userData?.fastGlass);

// Glass, as against something cut out by its own transparency. A pane is see-through uniformly: one number
// for the whole surface. Leaves, grilles, railings and decals get their shape from an alpha map or an alpha
// cutoff instead, and in a pass that only records depth and facing they would occlude as whole solid cards.
const isGlass = (m) => !!m && (m.transmission > 0 || m.userData?.glass || m.userData?.fastGlass
  || (m.transparent && m.opacity < 0.95 && !m.alphaMap && !(m.alphaTest > 0)));

// How much of a mesh you can see through, and how much of that is glass rather than something cut out by its
// own transparency. One object often carries several materials at once - a window frame and its pane
// together - and the ambient occlusion pass can only take or leave the whole object, so it goes by which of
// the two covers more of it.
const seeThroughShare = (o) => {
  const m = o.material;
  if (!Array.isArray(m)) return { all: isSeeThrough(m) ? 1 : 0, glass: isGlass(m) ? 1 : 0 };
  const groups = o.geometry?.groups;
  if (!groups || !groups.length) return { all: m.some(isSeeThrough) ? 1 : 0, glass: m.some(isGlass) ? 1 : 0 };
  let total = 0, see = 0, gl = 0;
  for (const g of groups) {
    total += g.count;
    if (isSeeThrough(m[g.materialIndex])) see += g.count;
    if (isGlass(m[g.materialIndex])) gl += g.count;
  }
  return total ? { all: see / total, glass: gl / total } : { all: 0, glass: 0 };
};

export class Viewer extends EventTarget {
  constructor(container) {
    super();
    this.container = container;
    this.S = defaultSettings();
    this.clock = new THREE.Clock();
    this.renderFrames = 4;
    this.dyn = { scale: 1, ema: 16, slow: 0, lastRender: 0 };
    this.animating = new Set();
    this.mixers = [];

    const claimed = globalThis.__gpuCanvas;
    if (claimed) delete globalThis.__gpuCanvas;
    const r = (this.renderer = new THREE.WebGLRenderer({
      canvas: claimed,
      antialias: false,
      powerPreference: 'high-performance',
      preferLowPower: false,
      alpha: true,
    }));
    textureSharpness(r); // tell the texture library what this machine can filter, before anything is made
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.AgXToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
    r.localClippingEnabled = true;
    r.info.autoReset = false;
    r.domElement.id = 'view';
    container.prepend(r.domElement);
    RectAreaLightUniformsLib.init();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 6000);
    this.camera.position.set(18, 5, 20);
    this.controls = new OrbitControls(this.camera, r.domElement);
    // Light inertia, Sketchfab-like: a short glide (about a quarter of a second at 60 fps) after release.
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.16, screenSpacePanning: true, maxPolarAngle: Math.PI * 0.497, minDistance: 0.05, zoomToCursor: true, zoomSpeed: 1.5, rotateSpeed: 0.7 });
    // Zoom toward whatever is under the cursor at a speed set by its distance, so zooming never stalls on an
    // orbit point that is already close. Runs in the capture phase, before the orbit controls see the event.
    // Wheel events that land on hotspot pins are passed on to the canvas so zoom works over them too.
    container.addEventListener('wheel', (e) => {
      const cv = r.domElement;
      if (e.target !== cv) {
        if (e.target.closest && e.target.closest('.hs-pin, .hs-layer, .m-layer')) { e.preventDefault(); e.stopPropagation(); cv.dispatchEvent(new WheelEvent('wheel', e)); }
        return;
      }
      if (this.controls.enabled && this.controls.enableZoom && !this.walking && e.deltaY && this.zoomPivot(e.clientX, e.clientY, e.deltaY < 0) === false) {
        e.preventDefault(); e.stopPropagation(); // already as far out as allowed
      }
    }, { capture: true, passive: false });
    // Two-finger pinch: same idea, pivoting on the point between the fingers.
    const touches = new Map();
    container.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      touches.set(e.pointerId, e);
      if (touches.size === 2 && this.controls.enabled && !this.walking) { const [a, b] = [...touches.values()]; this.zoomPivot((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, true); }
    }, { capture: true });
    const lift = (e) => touches.delete(e.pointerId);
    addEventListener('pointerup', lift, true); addEventListener('pointercancel', lift, true);
    this.controls.addEventListener('change', () => { this.markMotion(); if (!this.controls.autoRotate) this.noteSpin(this.controls.getAzimuthalAngle()); this.requestRender(); });
    this.controls.addEventListener('start', () => { this.interacting = true; });
    this.controls.addEventListener('end', () => { this.interacting = false; this.requestRender(3); });

    this.pmrem = new THREE.PMREMGenerator(r);

    // Sky (background) and an env scene used to bake image-based lighting.
    this.sky = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), skyCubeMaterial());
    this.sky.scale.setScalar(9000); this.sky.name = '__sky'; this.sky.frustumCulled = false; this.sky.renderOrder = -2;
    this.scene.add(this.sky);
    // Full sky model lives in its own scene and is baked into a cube map on sun changes.
    this.bgScene = new THREE.Scene();
    this.bgSky = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), skyMaterial());
    this.bgSky.scale.setScalar(100); this.bgScene.add(this.bgSky);
    this.skyCube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.skyCubeCam = new THREE.CubeCamera(0.1, 500, this.skyCube);
    this.sky.material.uniforms.tCube.value = this.skyCube.texture;
    this.envScene = new THREE.Scene();
    this.envSky = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), skyMaterial());
    this.envSky.material.uniforms.sunDisk.value = 0;
    this.envSky.scale.setScalar(100);
    this.envGround = new THREE.Mesh(new THREE.CircleGeometry(60, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x333333 }));
    this.envGround.position.y = -0.5;
    this.envScene.add(this.envSky, this.envGround);
    this.stars = this.makeStars(); this.scene.add(this.stars);
    this.moonDisc = this.makeMoon(); this.scene.add(this.moonDisc); this.moonDir = new THREE.Vector3(0, 1, 0);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.name = 'Sun'; this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0002; this.sun.shadow.normalBias = 0.025;
    this.scene.add(this.sun, this.sun.target);
    this.moon = new THREE.DirectionalLight(0x9db2ff, 0);
    this.moon.position.set(-30, 60, 20);
    this.scene.add(this.moon);

    this.modelRoot = new THREE.Group(); this.modelRoot.name = 'Model';
    this.pivot = new THREE.Group(); this.modelRoot.add(this.pivot);
    this.scene.add(this.modelRoot);
    this.helpers = new THREE.Group(); this.helpers.name = '__helpers'; this.scene.add(this.helpers);
    this.lights = [];
    this.sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.4);

    this.groundMesh = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 }));
    this.groundMesh.receiveShadow = true; this.groundMesh.name = '__ground'; this.groundMesh.visible = false;
    this.scene.add(this.groundMesh);
    this.scene.fog = new THREE.FogExp2(0xb8c4cf, 0.0028);

    this.initPost();
    this.horizonRT = new THREE.WebGLRenderTarget(8, 8, { type: THREE.FloatType });
    this.horizonCam = new THREE.PerspectiveCamera(40, 1, 0.1, 500);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.applyAll();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // The moon in the night sky: a full moon (grey disc with darker seas, a few craters, darker towards its edge)
  // in a faint halo, about three times its true size so it reads on screen. It rises opposite the sun.
  makeMoon() {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), R = 46, cx = 128, cy = 128;
    const halo = g.createRadialGradient(cx, cy, R * 0.9, cx, cy, 128);
    halo.addColorStop(0, 'rgba(200,215,255,0.22)'); halo.addColorStop(0.3, 'rgba(170,190,240,0.06)'); halo.addColorStop(1, 'rgba(150,170,230,0)');
    g.fillStyle = halo; g.fillRect(0, 0, 256, 256);
    g.save(); g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    const body = g.createRadialGradient(cx - 8, cy - 8, R * 0.1, cx, cy, R);
    body.addColorStop(0, '#f4f2ea'); body.addColorStop(0.8, '#e2dfd4'); body.addColorStop(1, '#bdb9ad');
    g.fillStyle = body; g.fillRect(cx - R, cy - R, R * 2, R * 2);
    // Seas: soft darker patches, roughly where the familiar ones are.
    g.filter = 'blur(3px)'; g.fillStyle = 'rgba(120,122,125,0.45)';
    for (const [x, y, rx, ry] of [[-14, -16, 13, 10], [6, -20, 10, 8], [16, -4, 9, 11], [-6, 2, 12, 9], [-22, 8, 8, 12], [4, 14, 7, 6]]) { g.beginPath(); g.ellipse(cx + x, cy + y, rx, ry, 0.4, 0, Math.PI * 2); g.fill(); }
    g.filter = 'none';
    // A few small craters with bright rims.
    for (const [x, y, r] of [[10, 26, 4], [-20, -30, 2.5], [26, 12, 3], [-30, 20, 2], [0, 34, 2.2]]) {
      g.beginPath(); g.arc(cx + x, cy + y, r, 0, Math.PI * 2); g.fillStyle = 'rgba(150,148,142,0.55)'; g.fill();
      g.beginPath(); g.arc(cx + x - 0.6, cy + y - 0.6, r, Math.PI * 1.1, Math.PI * 1.9); g.strokeStyle = 'rgba(255,255,250,0.6)'; g.lineWidth = 1; g.stroke();
    }
    g.restore();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false, opacity: 0 }));
    m.material.toneMapped = false; // its own brightness, not raised by the night exposure (its seas stay visible)
    m.name = '__moon'; m.userData.noAO = true; m.renderOrder = -1; m.frustumCulled = false; m.visible = false; m.raycast = () => {};
    return m;
  }
  makeStars() {
    const n = 2500, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random(), v = Math.random() * 0.95;
      const th = u * Math.PI * 2, ph = Math.acos(1 - v);
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * 3000; pos[i * 3 + 1] = Math.cos(ph) * 3000; pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 3000;
      const b = 0.4 + Math.random() * 1.6; col[i * 3] = b; col[i * 3 + 1] = b; col[i * 3 + 2] = b * (0.9 + Math.random() * 0.2);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    p.name = '__stars'; p.frustumCulled = false; p.renderOrder = -1;
    return p;
  }

  initPost() {
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    // Timed on the machine that draws it; gputime.js explains why switching passes off cannot measure this.
    this.gpuTimer = this.gpuTimer || new PassTimer(r);
    const c = (this.composer = new EffectComposer(r, rt));
    this.renderPass = new ScenePass(this.scene, this.camera, 4);
    c.addPass(this.renderPass);
    this.gpuTimer.watch(this.renderPass, 'scene');
    this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
    this.gtao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 16, distanceFallOff: 1, screenSpaceRadius: false });
    this.patchAO();
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    // Double-sided surfaces (curtains, leaves, thin walls) seen from behind must be in the AO depth too,
    // or the AO of whatever is behind them shows through as a ghost.
    this.gtao.normalMaterial.side = THREE.DoubleSide;
    const ov =this.gtao.overrideVisibility.bind(this.gtao);
    const rv = this.gtao.restoreVisibility.bind(this.gtao);
    // An HDRI background must stay out of the AO's normal buffer (its bright pixels turn the whole frame black).
    this.gtao.restoreVisibility = () => { rv(); if (this.aoBg !== undefined) { this.scene.background = this.aoBg; this.aoBg = undefined; } };
    this.gtao.overrideVisibility = () => {
      ov();
      this.aoBg = this.scene.background; this.scene.background = null;
      this.scene.traverse((o) => {
        if (o === this.sky || o === this.stars || o.name === '__helpers' || o.userData.noAO) o.visible = false;
        else if (o.isMesh) {
          // Glass stays in this pass. Hiding it meant the pass shaded whatever stood behind the pane - another
          // pane, a frame, the clutter of a room - and that thicket of depth breaks stops the denoiser
          // blending, so what reached the picture was the raw sampling noise. Measured through a pane: the
          // noise it added was gone with the glass left in, the picture was no lighter or darker for it, and
          // the join between pane and frame came out slightly lighter rather than ringed.
          // Anything else see-through stays out: leaves, curtains and decals are cut out by their
          // transparency, so in this pass they would occlude as whole solid cards.
          const sh = seeThroughShare(o);
          if (sh.all > 0.5 && sh.glass <= 0.5) o.visible = false;
        }
      });
    };
    c.addPass(this.gtao);
    this.gpuTimer.watch(this.gtao, 'ambient occlusion');
    this.reflectBuf = new ReflectBuffer(this);
    this.ssr = new SsrPass(this); this.ssr.enabled = false;
    c.addPass(this.ssr);
    this.gpuTimer.watch(this.ssr, 'reflections');
    this.bleed = new SsgiPass(this); this.bleed.enabled = false;
    c.addPass(this.bleed);
    this.gpuTimer.watch(this.bleed, 'bounced light');
    this.shafts = new ShaftPass(this); this.shafts.enabled = false;
    c.addPass(this.shafts);
    this.gpuTimer.watch(this.shafts, 'light shafts');
    this.outline = new OutlinePass(new THREE.Vector2(size.x, size.y), this.scene, this.camera);
    Object.assign(this.outline, { edgeStrength: 4, edgeGlow: 0, edgeThickness: 1.2, pulsePeriod: 0 });
    this.outline.visibleEdgeColor.set('#36b0f5'); this.outline.hiddenEdgeColor.set('#0b4f78');
    this.outline.enabled = false;
    c.addPass(this.outline);
    this.gpuTimer.watch(this.outline, 'outlines');
    this.bokeh = new BokehPass(this.scene, this.camera, { focus: 12, aperture: 0.0002, maxblur: 0.008 });
    this.bokeh.enabled = false;
    // Blur set separately in front of and behind the focus distance. How out of focus a point is goes as
    // (distance - focus) / distance, as with a real lens: nothing at the focus, rising behind it towards a limit
    // far away, and quickly in front of it.
    {
      const m = this.bokeh.materialBokeh;
      m.uniforms.blurNear = { value: 0.4 }; m.uniforms.blurFar = { value: 0.5 };
      m.fragmentShader = m.fragmentShader
        .replace('uniform float maxblur;', 'uniform float maxblur; uniform float blurNear; uniform float blurFar;')
        .replace(/float factor = \( focus \+ viewZ \);[^\n]*\n\s*vec2 dofblur = vec2 \( clamp\( factor \* aperture, -maxblur, maxblur \) \);/,
          'float dd = - viewZ; float coc = ( dd - focus ) / max( dd, 1e-3 );\n\t\t\tvec2 dofblur = vec2( maxblur * ( coc > 0.0 ? coc * blurFar : min( - coc, 1.0 ) * blurNear ) );');
      m.needsUpdate = true;
    }
    c.addPass(this.bokeh);
    this.gpuTimer.watch(this.bokeh, 'depth of field');
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.25, 0.55, 1.5);
    // Cap what feeds the bloom: a single pixel thousands of times brighter than its neighbours (the sun glinting
    // in chrome or glass) would otherwise spread into a hard-edged square through the bloom's coarse blur levels.
    {
      const hp = this.bloom.materialHighPassFilter, from = 'vec4 texel = texture2D( tDiffuse, vUv );';
      if (hp.fragmentShader.includes(from)) { hp.fragmentShader = hp.fragmentShader.replace(from, from + '\n\t\t\ttexel.rgb *= min( 1.0, 12.0 / max( max( texel.r, max( texel.g, texel.b ) ), 1e-4 ) );'); hp.needsUpdate = true; }
      // Keep the glow near what is glowing. The bloom is built from five blurs, each half the size of the one
      // before, and the coarsest of them spreads a bright flame across a good part of the picture. At a high
      // spread setting the original weighting lets that widest blur count for as much as the tightest; capping
      // it means more spread still softens the glow but can no longer wash the whole frame.
      const cm = this.bloom.compositeMaterial, mf = 'float mirrorFactor = 1.2 - factor;';
      if (cm.fragmentShader.includes(mf)) { cm.fragmentShader = cm.fragmentShader.replace(mf, 'float mirrorFactor = min( 0.5, 1.2 - factor );'); cm.needsUpdate = true; }
    }
    c.addPass(this.bloom);
    this.gpuTimer.watch(this.bloom, 'bloom');
    // Tone mapping, sRGB and the lens/colour grade run in ONE full-screen pass (was two).
    this.lens = gradePass();
    this.accum = new AccumPass(); this.accum.enabled = false;
    c.addPass(this.accum);
    this.gpuTimer.watch(this.accum, 'refine');
    c.addPass(this.lens);
    this.gpuTimer.watch(this.lens, 'lens');
    this.smaa = new SMAAPass(size.x, size.y);
    c.addPass(this.smaa);
    this.gpuTimer.watch(this.smaa, 'SMAA');

    // Navigation pipeline, used only while the camera moves: scene → tone map → lens/grade. No AO, bloom,
    // SMAA or depth of field. Allocated once, so switching between the two costs nothing.
    const frt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    const f = (this.fastComposer = new EffectComposer(r, frt));
    this.fastScene = new ScenePass(this.scene, this.camera, 0);
    f.addPass(this.fastScene);
    this.fastLens = gradePass(this.lens.uniforms);
    f.addPass(this.fastLens);
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.width = w; this.height = h;
    const pr = this.pixelRatio();
    // Fast / low pixel ratio (phones): skip MSAA. High pixel ratio: 2 samples. Else 4 on High only.
    const q = this.S.cam.quality;
    const samples = q === 'performance' || pr < 1 ? 0 : q === 'balanced' || pr > 1.25 ? 2 : 4;
    this.renderPass.setSamples(samples);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.reflectBuf?.setSize(Math.round(w * pr), Math.round(h * pr));
    // Navigation resolution can drop below full if moving stays slow; the result is upscaled to the canvas.
    const npr = pr * (this.dyn?.scale ?? 1);
    this.fastScene.setSamples(npr > 1.1 ? 0 : 2);
    this.fastComposer.setPixelRatio(npr);
    this.fastComposer.setSize(w, h);
    this.lens.uniforms.resolution.value.set(w * pr, h * pr);
    this.camera.aspect = w / h;
    if (this.camera.isOrthographicCamera) {
      const halfH = this.camera.baseHalfH ?? 1, halfW = halfH * this.camera.aspect;
      this.camera.left = -halfW; this.camera.right = halfW; this.camera.top = halfH; this.camera.bottom = -halfH;
    }
    this.camera.updateProjectionMatrix();
    this.requestRender(3);
    this.dispatchEvent(new Event('resize'));
  }

  pixelRatio() {
    const q = this.S.cam.quality, d = window.devicePixelRatio || 1;
    // Phones: Balanced and High use up to 1.5× (like the older smooth build); Fast stays at 1×.
    if (this.isPhone) {
      const base = q === 'performance' ? Math.min(d, 1) : Math.min(d, 1.5);
      return Math.max(0.5, base);
    }
    const base = q === 'high' ? Math.min(d, 1.5) : q === 'balanced' ? Math.min(d, 1) : Math.min(d, 1) * 0.75;
    return Math.max(0.5, base);
  }

  // Navigation quality: while the camera moves, skip the costly still-image passes (AO, SMAA, depth of field)
  // and restore them the moment it stops. Toggling passes never reallocates render targets, so there is no hitch.
  markMotion() { this.lastMotion = performance.now(); }
  // Which way the last drag turned the view. OrbitControls' azimuth runs the opposite way round to its
  // auto-rotate, so the sign is flipped to make "carry on the way I was going" come out right.
  noteSpin(az) {
    if (this.lastAz !== undefined) {
      let d = az - this.lastAz;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) > 0.004) this.spinDir = d > 0 ? -1 : 1;
    }
    this.lastAz = az;
  }
  setMotionMode(on) {
    this.motionMode = on;
    const F = this.S.fx;
    this.gtao.enabled = F.ao && !on;
    this.smaa.enabled = F.smaa && !on;
    this.bokeh.enabled = F.dof && !on;
    this.applyShafts(); this.applySSR();
    if (!on) this.requestRender(2);
  }
  // Only if navigation stays slow for a sustained stretch, step the render scale down once (sticky, no flip-flopping).
  setResScale(s) {
    if (!this.dyn || s === this.dyn.scale) return;
    this.dyn.scale = s;
    this.resize();
    this.dispatchEvent(new CustomEvent('autoscale', { detail: s }));
  }

  get reducedMotion() { return (this._rm ??= matchMedia('(prefers-reduced-motion: reduce)')).matches; }
  /* Note what this does NOT do: dirty the bounce pass's albedo buffer.

     It used to, and that was a mistake. The albedo buffer depends on the camera and on what is in the scene,
     and this method is called for a dozen reasons that touch neither - the window lights easing, water moving,
     a puddle coming into view. Since the window lights began syncing every frame it fired constantly, and
     each time it forced a whole extra pass over the building. The camera case is handled where the camera is
     actually checked, below, and the pass re-draws itself twice a second regardless as a backstop, so a
     change nothing told it about cannot leave it stale for long. */
  requestRender(n = 2) { this.renderFrames = Math.max(this.renderFrames, n); if (this.accum && !this.inRender) this.accum.reset(); }
  setAnimating(key, on) { if (on) this.animating.add(key); else this.animating.delete(key); this.requestRender(); }

  loop() {
    requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.elapsed = (this.elapsed || 0) + dt;
    this.dispatchEvent(new CustomEvent('tick', { detail: { dt } }));
    if (this.controls.enabled) this.controls.update(dt);
    const now = performance.now(), D = this.dyn;
    // Two different questions, and they used to share one answer. `camMoving` is whether the view is actually
    // moving - which decides whether there is any point refining a still frame. `motionMode` is whether to
    // drop to the light pipeline, which is a choice about frame rate.
    const camMoving = now - (this.lastMotion || 0) < 200;
    this.camMoving = camMoving;
    // On High the still-image passes stay on through walking, orbiting and pivoting (desktop migration behaviour).
    // Phones: High never holds while moving; only an explicit holdEffects (tour / auto-rotate) can.
    const hold = this.isPhone ? !!this.holdEffects : (this.holdEffects || this.S.cam.quality === 'high');
    const moving = camMoving && !hold;
    if (moving !== !!this.motionMode) this.setMotionMode(moving);
    const need = this.renderFrames > 0 || this.animating.size > 0 || this.mixers.length > 0
      || (this.accum && this.accum.n > 0 && this.accum.n < this.accumWant() && this.accumOk());
    if (!need) { if (this.live) { this.live = false; this.requestRender(2); } return; }
    // Frames drawn only because something animates (birds, people, a kiwi) while the view is still: capped
    // frame rate, and on Balanced and Fast the light navigation path. The full still image comes back once
    // everything stops.
    // Reads camMoving, not moving: this is the capped path for "something animates while the view is still",
    // and with the passes held on at High the view can be moving while motionMode is false. Using `moving`
    // here would cap walking to 30 fps the moment a bird was on screen.
    const live = !camMoving && (this.animating.size > 0 || this.mixers.length > 0) && !this.capturing;
    if (live) {
      const cap = this.S.cam.quality === 'high' ? 33 : 40;
      if (now - (D.lastRender || 0) < cap - 2) return;
      if (!this.live) { this.live = true; }
    } else if (this.live) { this.live = false; }
    this.renderFrames = Math.max(0, this.renderFrames - 1);
    if (moving && this.autoScale !== false && now - D.lastRender < 150) {
      D.ema = D.ema * 0.9 + (now - D.lastRender) * 0.1;
      D.slow = D.ema > 34 ? D.slow + 1 : Math.max(0, D.slow - 2);
      if (D.slow > 60 && D.scale > 0.5) { D.slow = 0; D.ema = 16; this.setResScale(Math.max(0.5, D.scale - 0.25)); }
    }
    // Sustained slow frames (camera moving or things animating): tell the app, which may step quality down.
    if (now - D.lastRender < 250) {
      const gap = now - D.lastRender;
      this.frameEma = (this.frameEma ?? 16) * 0.94 + gap * 0.06;
      this.slowFor = this.frameEma > (live ? 62 : 45) ? (this.slowFor || 0) + gap / 1000 : 0;
      if (this.slowFor > 4) { this.slowFor = 0; this.frameEma = 16; this.dispatchEvent(new Event('slow')); }
    }
    D.lastRender = now;
    this.renderFrame(dt);
  }

  renderFrame(dt = 0) {
    this.inRender = true;
    try { this.renderBody(dt); } finally { this.inRender = false; }
  }

  renderBody(dt = 0) {
    for (const m of this.mixers) m.update(dt);
    if (this.mixers.length) this.shadowSoft = true;
    // A moving thing's shadow, at most every shadowRate() ms.
    if (this.shadowSoft && performance.now() - (this.shadowAt || 0) >= this.shadowRate()) { this.shadowSoft = false; this.renderer.shadowMap.needsUpdate = true; }
    if (this.renderer.shadowMap.needsUpdate) this.shadowAt = performance.now();
    if (this.demoUpdate) this.demoUpdate(this.elapsed);
    this.dispatchEvent(new CustomEvent('beforeRender', { detail: { dt } }));
    this.applyVerticals();
    if (this.envDirty && performance.now() - (this.envBuilt || 0) > 140) { this.envDirty = false; this.envBuilt = performance.now(); this.rebuildEnv(); }
    else if (this.envDirty) this.requestRender(2);
    this.lens.uniforms.time.value = this.elapsed;
    SHARED.time.value = this.elapsed;
    SHARED.inside.value = this.insideK || 0;
    this.stars.position.copy(this.camera.position);
    if (this.moonDisc.visible) { this.moonDisc.position.copy(this.camera.position).addScaledVector(this.moonDir, 2800); this.moonDisc.scale.setScalar(2800 * 0.085); }
    if (this.lights.length) this.cullLights();
    const light = this.motionMode || (this.live && this.S.cam.quality !== 'high');
    const sig = this.accumSig || (this.accumSig = new Float64Array(18));
    const cm = this.camera.matrixWorld.elements, pm = this.camera.projectionMatrix.elements;
    let moved = false;
    for (let i = 0; i < 16; i++) if (sig[i] !== cm[i]) { moved = true; break; }
    if (sig[16] !== pm[0] || sig[17] !== pm[5]) moved = true;
    if (moved) { this.accum.reset(); if (this.bleed) this.bleed.albedoDirty = true; for (let i = 0; i < 16; i++) sig[i] = cm[i]; sig[16] = pm[0]; sig[17] = pm[5]; }
    const refine = !light && this.accumOk();
    this.accum.want = this.accumWant();
    this.accum.enabled = refine;
    if (refine && !this.accum.done) {
      // The camera moved a fraction of a pixel, on a Halton (2,3) sequence: it spreads the samples inside the
      // pixel far more evenly than random offsets would, so an edge resolves in a dozen samples instead of
      // hundreds. Added onto the projection rather than rebuilt, so the two-point perspective shift survives.
      const sz = this.renderer.getDrawingBufferSize(this.tmpSz || (this.tmpSz = new THREE.Vector2()));
      const e = this.camera.projectionMatrix.elements, k = this.accum.n + 1;
      e[8] += (2 * (halton(k, 2) - 0.5)) / Math.max(1, sz.x);
      e[9] += (2 * (halton(k, 3) - 0.5)) / Math.max(1, sz.y);
      this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
      // The golden angle never repeats a direction, so each sample looks somewhere the others did not.
      this.aoTurn(k * 2.39996323);
    } else if (!refine && this.accum.n) this.accum.reset();   // only when refining is off, never on finishing
    if (!refine) this.aoTurn(0);
    // Jittered sampling resolves edges better than SMAA does, and SMAA on each sample would only smear them.
    this.smaa.enabled = this.S.fx.smaa && !this.motionMode && !refine;
    this.renderMirror(light);
    this.renderer.info.reset();
    // Which surfaces reflect, drawn just before the chain that reads it.
    if (this.ssr.enabled) this.reflectBuf.render(this.renderer);
    this.gpuTimer?.begin(this.composer.passes);
    (light ? this.fastComposer : this.composer).render(dt);
    this.gpuTimer?.poll();
    // Mirroring puddles came into view on this frame: draw again so they have their reflection.
    if (SHARED.mirrorSeen.size && !SHARED.mirrorInfo.value.x && this.mirrorAllowed(light)) this.requestRender(2);
    // Moving water in view keeps frames coming, as animation (capped rate, light path), not as full redraws.
    const water = SHARED.waterSeen && !this.reducedMotion; SHARED.waterSeen = false;
    if (water !== this.animating.has('water')) this.setAnimating('water', water);
    this.stats = { calls: this.renderer.info.render.calls, tris: this.renderer.info.render.triangles, mode: this.motionMode ? 'navigating' : 'still' };
    this.insideEase(dt);
    this.portals?.update(dt);
    this.aoEase(dt);
    this.dispatchEvent(new CustomEvent('frame', { detail: { dt } }));
  }

  // ---------- Puddle mirror ----------
  // Puddles mirror what stands around them (not just the sky): before the frame, the scene is drawn once more as
  // seen from below the puddles' surface, at reduced size, and the wet materials look their reflection up in it.
  // One level plane per frame, at the height of the puddled ground in view. Only while such puddles are in view.
  // Not on the Fast quality setting (which the app also steps down to by itself when frames run slow).
  // Phones keep a lighter still stack (GTAO + bloom + SMAA). Desktop runs the full migration-era path.
  phoneStillLite() { return !!this.isPhone; }

  mirrorAllowed() {
    if (this.phoneStillLite()) return false;
    return this.S.cam.quality !== 'performance' && this.camera.isPerspectiveCamera && !this.renderPass?.overrideMaterial;
  }
  renderMirror(light = false) {
    const seen = SHARED.mirrorSeen, info = SHARED.mirrorInfo.value;
    const M = this.mirrorState || (this.mirrorState = { cam: new THREE.PerspectiveCamera(), rc: new THREE.Raycaster(), last: new THREE.Matrix4(), y: null, rt: null, objs: [] });
    info.x = 0;
    if (!seen.size || !this.mirrorAllowed(light)) { seen.clear(); return; }
    const cam = this.camera, objs = [...seen].filter((o) => o.parent && this.visibleChain(o)); seen.clear();
    if (!objs.length) return;
    // The height of the puddled ground looked at: a few rays through the lower part of the view (again only when
    // the camera or the set of meshes has changed).
    const same = M.last.equals(cam.matrixWorld) && M.objs.length === objs.length && M.objs.every((o, i) => o === objs[i]);
    if (!same || M.y === null) {
      M.last.copy(cam.matrixWorld); M.objs = objs;
      const ys = [], rc = M.rc, p = new THREE.Vector2(), nrm = new THREE.Vector3();
      rc.firstHitOnly = true;
      for (const [x, y] of [[0, -0.35], [0, -0.75], [-0.55, -0.55], [0.55, -0.55], [0, 0.05], [-0.3, -0.9], [0.3, -0.9]]) {
        rc.setFromCamera(p.set(x, y), cam);
        const h = rc.intersectObjects(objs, false)[0]; if (!h?.face) continue;
        nrm.copy(h.face.normal).transformDirection(h.object.matrixWorld);
        if (nrm.y > 0.9) ys.push(h.point.y);
      }
      if (ys.length) {
        // The most common height among the hits (within 5 cm), nearest the view's centre on a tie.
        let best = ys[0], bn = 0;
        for (const y of ys) { const n = ys.filter((v) => Math.abs(v - y) < 0.05).length; if (n > bn) { bn = n; best = y; } }
        M.y = best;
      } else if (M.y === null) return;
    }
    const y0 = M.y, pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    if (pos.y <= y0 + 0.02) return; // under the water's surface
    // The camera's mirror image below the plane.
    const e = cam.matrixWorld.elements, fwd = new THREE.Vector3(-e[8], -e[9], -e[10]), up = new THREE.Vector3(e[4], e[5], e[6]);
    const V = M.cam;
    V.position.set(pos.x, 2 * y0 - pos.y, pos.z);
    V.up.set(up.x, -up.y, up.z);
    V.lookAt(pos.x + fwd.x, 2 * y0 - (pos.y + fwd.y), pos.z + fwd.z);
    V.near = cam.near; V.far = cam.far;
    V.updateMatrixWorld(); V.matrixWorldInverse.copy(V.matrixWorld).invert();
    V.projectionMatrix.copy(cam.projectionMatrix);
    // World point → where it is in the mirror picture.
    SHARED.mirrorMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(V.projectionMatrix).multiply(V.matrixWorldInverse);
    // Only what is above the water is mirrored: the near plane is tilted onto the water (an oblique projection),
    // so nothing has to be clipped in the materials.
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(y0 + 0.01)).applyMatrix4(V.matrixWorldInverse);
    const c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), pe = V.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(c.x) + pe[8]) / pe[0], (Math.sign(c.y) + pe[9]) / pe[5], -1, (1 + pe[10]) / pe[14]);
    c.multiplyScalar(2 / c.dot(q));
    pe[2] = c.x; pe[6] = c.y; pe[10] = c.z + 1; pe[14] = c.w;
    V.projectionMatrixInverse.copy(V.projectionMatrix).invert();
    // Its picture: half size (three quarters on High), no post effects.
    const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
    const k = this.S.cam.quality === 'high' ? 0.75 : 0.5, w = Math.max(64, Math.round(size.x * k)), hgt = Math.max(64, Math.round(size.y * k));
    if (!M.rt) { M.rt = new THREE.WebGLRenderTarget(w, hgt, { type: THREE.HalfFloatType, samples: 0 }); M.rt.texture.name = 'puddle mirror'; }
    else if (M.rt.width !== w || M.rt.height !== hgt) M.rt.setSize(w, hgt);
    // Not mirrored: handles, outlines, labels and other helpers. Nor the sky: where nothing is drawn the picture
    // stays empty (alpha 0) and the puddle keeps its own reflection of the sky, which is sharper and costs nothing.
    const hidden = [];
    for (const o of this.scene.children) if (o.visible && (o === this.helpers || o === this.sky || o === this.stars || o === this.moonDisc || o === this.grounded || o.userData.noMirror || o.isTransformControlsRoot || o.isLine || o.isSprite || /^__(gizmo|objgizmo|viewmodel|levels|measure|hotspot|outline|laser|ghost)/.test(o.name))) { o.visible = false; hidden.push(o); }
    // Nor the puddled ground itself: where it rises above the mirror plane (a cambered road, a sloping yard) its
    // unlit underside would otherwise stand in front of everything it should mirror.
    for (const o of M.objs) if (o.visible) { o.visible = false; hidden.push(o); }
    SHARED.mirror.value = SHARED.mirrorBlank; SHARED.inMirror = true; // a picture cannot be drawn while it is read
    const prevRT = r.getRenderTarget(), prevAuto = r.autoClear, water = SHARED.waterSeen, bg = this.scene.background;
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.autoClear = true; this.scene.background = null; r.setClearColor(0x000000, 0);
    r.setRenderTarget(M.rt); r.clear(); r.render(this.scene, V); r.setRenderTarget(prevRT);
    r.autoClear = prevAuto; this.scene.background = bg; r.setClearColor(cc, ca); SHARED.inMirror = false; SHARED.waterSeen = water;
    for (const o of hidden) o.visible = true;
    SHARED.mirror.value = M.rt.texture;
    info.set(1, y0, 0, 0);
  }

  // Two-point perspective: keep verticals straight with a lens shift instead of tilting the camera.
  // Idempotent: the pitch comes from the orbit target, not from the camera's current (already shifted)
  // orientation, so calling it again before a pick gives the exact matrices used for the last frame.
  applyVerticals() {
    const cam = this.camera;
    cam.updateProjectionMatrix();
    if (!this.S.cam.verticals || this.walking || this.freeLook) { cam.updateMatrixWorld(); return; }
    const dir = this.controls.target.clone().sub(cam.position);
    if (dir.lengthSq() < 1e-10) { cam.updateMatrixWorld(); return; }
    dir.normalize();
    const pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));
    const k = 1 - smooth(0.6, 1.0, Math.abs(pitch));
    if (k <= 0) { cam.lookAt(this.controls.target); cam.updateMatrixWorld(); return; }
    const keep = pitch * (1 - k);
    const horiz = new THREE.Vector3(dir.x, 0, dir.z).normalize();
    const look = horiz.clone().multiplyScalar(Math.cos(keep)); look.y = Math.sin(keep);
    cam.lookAt(cam.position.clone().add(look));
    cam.updateMatrixWorld();
    const e = cam.projectionMatrix.elements;
    e[9] = e[5] * Math.tan(pitch - keep);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }

  // ---------- Settings application ----------
  applyAll() {
    this.applyTone(); this.applyFX(); this.applyFocal(); this.applyQuality();
    this.applyEnv();
  }

  applyTone() {
    const T = this.S.tone;
    this.renderer.toneMapping = TONEMAPS[T.map] ?? THREE.AgXToneMapping;
    let ev = T.ev;
    if (T.autoEV && this.S.env.mode === 'sky') {
      const el = this.sunEl ?? 0.6;
      ev += 2.4 * (1 - smooth(-0.12, 0.17, el)) + 0.35 * this.S.sun.cloud;
    }
    // Indoors the eye opens. A room lit through its windows carries a small fraction of the light outside, so
    // an exposure set for the garden leaves it muddy, and one set for the room blows the windows out - which
    // is what an eye does too, and why a photograph of an interior is exposed for the interior. Eased in and
    // out by insideEase, so it is a pupil rather than a switch.
    if (T.autoEV) ev += (T.indoorEV ?? 0.7) * (this.insideK || 0);
    this.renderer.toneMappingExposure = Math.pow(2, ev);
    this.requestRender();
  }
  // Ambient occlusion is tuned for daylight outdoors, where it only darkens creases. Indoors there is little
  // direct light to hide it and every wall is near another, so the same setting greys whole rooms: with the camera
  // inside, it is eased to a share of its strength and a shorter reach (aoIn: 0 outdoors, 1 indoors).
  // GTAO's radius is given in metres, but the artefact it produces is governed by how many *pixels*
  // that radius covers. Once the camera is far enough back that the radius spans only a few pixels --
  // which is the normal case looking at a whole building from outside -- every sample lands in the same
  // texels, so `viewDelta` collapses to depth-buffer rounding, `normalize()` blows that up into a random
  // direction, and the `max(0., ...)` that accumulates the horizon can only ever *add* occlusion. Rectified
  // noise reads as a flat grey wash over surfaces that face straight out, plus visible speckle, and because
  // a *wider* radius spans more pixels and samples cleanly, the slider appears to work backwards.
  // Measured on a flat wall: the wash disappears once the radius covers about 9 pixels.
  //
  // So clamp the radius into a usable pixel footprint, per pixel, using that pixel's own depth. The upper
  // bound matters too: close up, a 3 m radius covers most of the screen, which smears the AO and thrashes
  // the texture cache for no visual gain.
  //
  // `thickness` -- the window that decides whether a sample counts as an occluder -- was a fixed 1.2 m
  // regardless of radius, so at the bottom of the slider the AO still reached twelve times further than
  // the slider claimed. Tie it to the radius actually used so the reach matches the setting.
  // Which way each pixel's horizon search is turned (see patchAO).
  aoTurn(a) { const u = this.gtao?.gtaoMaterial?.uniforms?.aoTurn; if (u && u.value !== a) u.value = a; }
  patchAO() {
    const m = this.gtao.gtaoMaterial;
    const u = m.uniforms;
    // The floor is a pixel count because what it prevents is a pixel problem: samples landing in the same
    // texels. The ceiling is not — what it prevents is the radius covering too much of the screen — so it is
    // a share of the viewport height. Written as 64 pixels it silently tied the reach in metres to the window
    // size, so the same room shaded differently on a larger or higher-density screen, and at any distance an
    // interior is viewed from it cut a 0.55 m radius to between 4 and 23 cm.
    u.aoPxMin = { value: 10 };
    u.aoMaxScreen = { value: 0.25 };
    u.aoThick = { value: 2.0 };
    // Anchor past the screen-space-radius block so the clamp is the last word on the radius either way.
    const anchor = /float distanceFalloffToUse = thickness;[\s\S]*?#endif/;
    const gate = 'abs(viewDelta.z) < thickness';
    let fs = m.fragmentShader;
    if (!anchor.test(fs) || fs.split(gate).length - 1 !== 2) return; // three.js changed the shader; leave it alone
    fs = fs.replace('uniform float thickness;', 'uniform float thickness;\nuniform float aoPxMin;\nuniform float aoMaxScreen;\nuniform float aoThick;');
    fs = fs.replace(anchor, (hit) => hit + `
      #if PERSPECTIVE_CAMERA == 1
        float worldPerPixel = 2.0 * abs(viewPos.z) / (cameraProjectionMatrix[1][1] * resolution.y);
      #else
        float worldPerPixel = 2.0 / (cameraProjectionMatrix[1][1] * resolution.y);
      #endif
      // resolution cancels out of the ceiling: aoMaxScreen * resolution.y * worldPerPixel is aoMaxScreen * 2|z| / P[1][1]
      radiusToUse = clamp(radiusToUse, aoPxMin * worldPerPixel, aoMaxScreen * resolution.y * worldPerPixel);
      float thicknessToUse = radiusToUse * aoThick;`);
    fs = fs.split(gate).join('abs(viewDelta.z) < thicknessToUse');

    // Each pixel searches for its horizon along only three directions, turned by a pattern that repeats every
    // five pixels - which is the fine grid of dots that shows on a flat wall. Reflections and light shafts have
    // the same trouble and are already cured the same way: move the sampling between refinement frames and the
    // averaging does the rest. Without this the pattern is pinned to the pixel grid, so every frame of a still
    // picture draws exactly the same dots and averaging fifty of them changes nothing.
    //
    // Only the still frames turn. While anything moves the angle is held at zero, because sampling that changes
    // from frame to frame with nothing averaging it is a boil, which is worse than a steady pattern.
    if (fs.includes('vec3 randomVec = noiseTexel.xyz * 2.0 - 1.0;')) {
      u.aoTurn = { value: 0 };
      fs = fs.replace('uniform float thickness;', 'uniform float thickness;\nuniform float aoTurn;');
      fs = fs.replace('vec3 randomVec = noiseTexel.xyz * 2.0 - 1.0;', `vec3 randomVec = noiseTexel.xyz * 2.0 - 1.0;
      randomVec.xy = mat2(cos(aoTurn), -sin(aoTurn), sin(aoTurn), cos(aoTurn)) * randomVec.xy;`);
    }
    m.fragmentShader = fs;
    m.needsUpdate = true;
    this.aoPatched = true;
  }

  applyAO() {
    const F = this.S.fx, k = this.aoIn || 0, share = F.aoInterior ?? 0.45;
    this.gtao.updateGtaoMaterial({ radius: F.aoRadius * (1 - 0.4 * k) });
    this.gtao.blendIntensity = F.aoIntensity * (1 + (share - 1) * k);
  }
  aoEase(dt) {
    if (!this.S.fx.ao || !this.model) return;
    this.aoT = (this.aoT || 0) - dt;
    this.aoWant = this.inside ? 1 : 0;   // held steady by insideEase, which samples it
    const k = this.aoIn || 0, want = this.aoWant || 0;
    if (k === want) return;
    const step = Math.min(1, dt * 2.5);
    this.aoIn = Math.abs(want - k) < 0.02 ? want : k + (want - k) * step;
    this.applyAO(); this.requestRender();
  }

  // Light shafts: on High and Balanced quality (not Fast), and not while the view moves (the fast pipeline is used
  // then anyway). Needs the scene's depth picture, kept only while they are on.
  // High quality only: a reflection costs a second march of the depth buffer, and it is the one effect here
  // that a middle-of-the-road machine would feel.
  applySSR() {
    const on = !this.phoneStillLite() && !!this.S.fx.ssr && this.S.cam.quality === 'high' && !this.motionMode;
    this.ssr.enabled = on;
    if (on) this.renderPass.wantDepth = true;
    this.applyBleed();
    if (this.reflectBuf) this.reflectBuf.dirty = true;   // roughness or the per-material dial may have changed
  }

  // Same bargain as the reflections: it reads the depth picture, it is dithered, and it is worth its cost only
  // on a still frame where the dither averages out.
  applyBleed() {
    const on = !this.phoneStillLite() && !!this.S.fx.bleed && this.S.cam.quality === 'high' && !this.motionMode;
    this.bleed.enabled = on;
    if (on) this.renderPass.wantDepth = true;
  }

  applyShafts() {
    const on = !this.phoneStillLite() && !!this.S.fx.shafts && this.S.cam.quality !== 'performance' && !this.motionMode;
    this.shafts.enabled = on;
    if (on) this.renderPass.wantDepth = true;
  }
  // The sun's shadow edge widening with distance (S.sun.penumbra: 0 off, 1 the real sun, more to exaggerate it),
  // on High quality. As a shadow-map width per unit of its depth: the sun's half-angle (0.00465 rad) × the
  // depth range ÷ the width the map covers.
  applyPenumbra() {
    const s = this.S.sun.penumbra ?? 2, cam = this.sun.shadow.camera;
    // High only (desktop): about 30 shadow-map reads per pixel instead of 9. Phones stay on plain soft PCF.
    const on = s > 0 && this.S.cam.quality === 'high' && !this.phoneStillLite();
    this.sun.shadow.radius = on ? -(0.00465 * s * (cam.far - cam.near)) / Math.max(1e-3, cam.right - cam.left) : 1;
    this.requestRender(2);
  }
  applyFX() {
    const F = this.S.fx;
    this.gtao.enabled = F.ao && !this.motionMode;
    this.applyAO();
    this.bloom.enabled = F.bloom && F.bloomStrength > 0;
    this.bloom.strength = F.bloomStrength; this.bloom.radius = F.bloomRadius; this.bloom.threshold = F.bloomThreshold;
    this.bokeh.enabled = F.dof && !this.motionMode && !this.phoneStillLite();
    this.applyShafts(); this.applySSR();
    this.bokeh.uniforms.focus.value = F.focus;
    this.bokeh.uniforms.blurNear.value = F.dofNear ?? 0.4; this.bokeh.uniforms.blurFar.value = F.dofFar ?? 0.5;
    this.bokeh.uniforms.maxblur.value = 0.02;
    const u = this.lens.uniforms;
    u.vignette.value = F.vignette; u.ca.value = F.ca; u.grain.value = F.grain; u.sharpen.value = F.sharpen; u.clarity.value = F.clarity ?? 0.35;
    u.saturation.value = F.sat; u.contrast.value = F.contrast; u.brightness.value = F.bright; u.temperature.value = F.temp; u.tint.value = F.tint;
    this.smaa.enabled = F.smaa && !this.motionMode;
    this.requestRender();
  }

  applyFocal() {
    const f = this.S.cam.focal;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(24 / (2 * f)));
    if (this.camera.isOrthographicCamera) {
      // No vanishing point to widen, so the lens sets how much of the building fits across the frame.
      const t = this.controls?.target, d = t ? Math.max(0.2, this.camera.position.distanceTo(t)) : 10;
      this.camera.baseHalfH = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * d;
      const hw = this.camera.baseHalfH * (this.camera.aspect || 1);
      this.camera.left = -hw; this.camera.right = hw; this.camera.top = this.camera.baseHalfH; this.camera.bottom = -this.camera.baseHalfH;
    }
    this.camera.updateProjectionMatrix();
    // Whichever way the view was last dragged. OrbitControls turns one way only, by the sign of the speed.
    this.controls.autoRotate = this.S.cam.autoRotate;
    this.controls.autoRotateSpeed = 0.6 * (this.spinDir || 1);
    this.setAnimating('autorotate', this.S.cam.autoRotate);
    this.requestRender();
  }

  // Beyond this the picture stops changing in any way anyone can see, and the GPU should go back to sleep.
  accumWant() {
    if (this.phoneStillLite() || !this.S.fx.refine || !this.accum) return 0;
    const q = this.S.cam.quality;
    return q === 'high' ? 48 : q === 'balanced' ? 24 : 12;
  }
  // Still, nothing animating, nothing left to rebuild: the one moment there is budget going spare.
  accumOk() {
    // camMoving as well as motionMode: at High the passes are held on while the view moves, so motionMode is
    // false there, and without this the refinement would restart every frame of a walk - burning two
    // full-screen passes on a single sample and switching SMAA off while it did it.
    return this.accumWant() > 0 && !this.motionMode && !this.camMoving && !this.live && !this.capturing
      && !this.animating.size && !this.mixers.length && !this.envDirty;
  }
  /* Why the refinement is or is not running, in one word, for the readout.

     It is held off by anything that moves, and the whole picture is refined or none of it, so a cat asleep
     round the back is enough to stop it everywhere. From the outside that is indistinguishable from the
     feature being broken - the picture simply never sharpens and nothing says why. Naming the culprit is
     the difference between a setting somebody can use and one they assume is faulty. */
  accumWhy() {
    if (!this.S.fx.refine) return 'off';
    if (!this.accum || !this.accumWant()) return 'off';
    if (this.motionMode) return 'moving';
    if (this.capturing) return 'saving';
    /* Before `live`, deliberately. `live` is not a cause - it is set further down this file precisely
       *because* something is animating, so asking it first answers "why is nothing refining?" with "because
       it is not refining". The name of the thing that is moving is the whole value of this readout. */
    if (this.animating.size) return [...this.animating][0];
    if (this.mixers.length) return 'animation';
    if (this.live) return 'live';
    if (this.envDirty) return 'sky';
    return null;                                   // nothing in the way: it is gathering
  }

  applyQuality() {
    const q = this.S.cam.quality;
    // Phones: Fast 1024; Balanced/High 4096 soft shadows (no puddle mirror / PCSS — see phoneStillLite).
    const res = this.phoneStillLite()
      ? (q === 'performance' ? 1024 : 4096)
      : (q === 'high' ? this.S.sun.shadowRes : q === 'balanced' ? 2048 : 1024);
    if (this.sun.shadow.mapSize.x !== res) {
      this.sun.shadow.mapSize.set(res, res);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    this.gtao.updateGtaoMaterial({ samples: q === 'performance' ? 8 : 16 });
    this.bleed?.quality(q);
    // Fast: plain filtered shadows (one lookup per pixel fewer passes than the soft kind).
    const type = q === 'performance' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    if (this.renderer.shadowMap.type !== type) { this.renderer.shadowMap.type = type; this.scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); }); }
    this.applyPenumbra(); this.applyShafts(); this.applySSR();
    this.resize();
    this.shadowsDirty();
  }

  // Redraw the sun's shadow map. Something moving every frame (people walking, the avatar, a car, a door
  // swinging) passes soft = true: its shadow follows at a capped rate instead of every frame, which is the
  // single largest saving while things animate (the shadow pass draws the whole model again).
  shadowsDirty(soft = false) {
    if (soft) this.shadowSoft = true; else this.renderer.shadowMap.needsUpdate = true;
    this.requestRender();
  }
  shadowRate() { const q = this.S.cam.quality; return q === 'high' ? 33 : q === 'balanced' ? 66 : 100; } // ms between moving shadows

  applyEnv() {
    const E = this.S.env;
    this.sky.visible = false; this.stars.visible = false; this.moonDisc.visible = false;
    if (this.grounded) { this.scene.remove(this.grounded); this.grounded.geometry.dispose(); this.grounded = null; }
    this.scene.backgroundBlurriness = 0; this.scene.backgroundIntensity = 1;
    this.scene.environmentRotation.set(0, 0, 0); this.scene.backgroundRotation.set(0, 0, 0);
    this.scene.environmentIntensity = E.intensity;
    this.applyEnvLight();
    if (E.mode === 'sky') {
      this.scene.background = null;
      this.applySun();
      this.envDirty = true;
      if (E.skyReflect && (!this.hdriTex || this.hdriSrc !== E.reflectHdri)) this.loadHDRI(E.reflectHdri);
      else this.applyReflectMap();
      if (E.bg === 'color') this.scene.background = new THREE.Color(E.bgColor);
      else this.sky.visible = true;
      this.stars.visible = this.sky.visible && this.stars.material.opacity > 0.01;
    this.moonDisc.visible = this.sky.visible && this.moonDisc.material.opacity > 0.01;
      this.moonDisc.visible = this.sky.visible && this.moonDisc.material.opacity > 0.01;
    } else if (E.mode === 'hdri') {
      this.loadHDRI(E.hdri);
      this.applySun();
    } else {
      if (!this.roomEnv) this.roomEnv = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environment = this.roomEnv;
      this.scene.background = new THREE.Color(E.bgColor);
      this.applySun();
    }
    this.updateGround();
    this.applyTone();
    this.requestRender();
  }

  async loadHDRI(src) {
    const E = this.S.env;
    const token = (this.hdriToken = {});
    let tex;
    try {
      this.dispatchEvent(new CustomEvent('busy', { detail: { msg: 'Loading environment', on: true } }));
      if (typeof src === 'string') {
        if (!this.hdriCache) this.hdriCache = new Map();
        if (this.hdriCache.has(src)) tex = this.hdriCache.get(src);
        else {
          // Bundled maps ship as base64 text so they can be served with the page.
          const b64 = await (await fetch(`./hdri/${src}.txt`)).text();
          const bin = Uint8Array.from(atob(b64.trim()), (c) => c.charCodeAt(0));
          const d = new RGBELoader().setDataType(THREE.HalfFloatType).parse(bin.buffer);
          tex = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, d.type);
          tex.colorSpace = THREE.LinearSRGBColorSpace; tex.minFilter = tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = false; tex.flipY = true; tex.needsUpdate = true;
          this.hdriCache.set(src, tex);
        }
      } else {
        const url = URL.createObjectURL(src);
        const ext = src.name.split('.').pop().toLowerCase();
        tex = await (ext === 'exr' ? new EXRLoader() : new RGBELoader()).loadAsync(url);
        URL.revokeObjectURL(url);
        this.customHDRI = tex;
        if (E.mode === 'sky') E.reflectHdri = 'custom'; else E.hdri = 'custom';
      }
    } catch (e) {
      this.dispatchEvent(new CustomEvent('error', { detail: { msg: 'That environment map could not be read. Use an equirectangular .hdr or .exr file.' } }));
      return;
    } finally {
      this.dispatchEvent(new CustomEvent('busy', { detail: { on: false } }));
    }
    if (token !== this.hdriToken) return;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    this.hdriTex = tex;
    this.hdriSrc = typeof src === 'string' ? src : 'custom';
    if (this.S.env.mode === 'hdri') this.applyHDRIView();
    else this.applyReflectMap();
  }

  applyHDRIView() {
    const E = this.S.env, tex = this.hdriTex;
    if (!tex || E.mode !== 'hdri') return;
    this.scene.environment = tex;
    this.scene.environmentIntensity = E.intensity;
    const rot = THREE.MathUtils.degToRad(E.rot);
    this.scene.environmentRotation.set(0, rot, 0); this.scene.backgroundRotation.set(0, rot, 0);
    if (this.grounded) { this.scene.remove(this.grounded); this.grounded.geometry.dispose(); this.grounded = null; }
    if (E.bg === 'color') this.scene.background = new THREE.Color(E.bgColor);
    else if (E.bg === 'grounded') {
      this.scene.background = null;
      this.grounded = new GroundedSkybox(tex, E.grounded * 0.08 + 1.2, E.grounded * 6);
      this.grounded.position.y = E.grounded * 0.08 + 1.2 - 0.01; this.grounded.rotation.y = rot; this.grounded.userData.noAO = true;
      this.scene.add(this.grounded);
    } else { this.scene.background = tex; this.scene.backgroundBlurriness = E.bg === 'blur' ? E.blur : 0; this.scene.backgroundIntensity = E.intensity; }
    this.updateGround();
    this.requestRender();
  }

  // How much the environment lights the model, apart from how much it is reflected in it. An HDRI is both a
  // picture to mirror and a light source; indoors the light is usually the wrong one, because the room is being
  // lit by an outdoor sky that its own walls would have shut out.
  applyEnvLight() {
    // Indoors, where the windows are doing the lighting, the sky's all-directions share is taken back down by
    // as much as they give (see portals.js). Outside, and with them off, this is 1 and nothing changes.
    const taken = Math.min(0.9, this.portals?.share() ?? 0);
    const v = (this.S.env.light ?? 1) * (1 - taken);
    // Guarded here rather than at the caller, so the share can be handed over smoothly every frame without
    // asking for a redraw when nothing has actually moved - which would stop the still frame ever settling.
    if (Math.abs(v - (this.envLightAt ?? -1)) < 1e-4) return false;
    this.envLightAt = v;
    setEnvLight(this.model || this.modelRoot, v);
    this.requestRender();
    return true;
  }

  /* Reflecting an environment map while the sky does the lighting.

     A physical sky is the right thing to light a building with and a dull thing to see in its windows: it is a
     smooth gradient, so a pane of glass reflects a smooth wash and reads as flat grey. The usual answer in an
     architectural render is to light from one place and reflect another - sky for the light, a photographed
     environment for what the glazing shows. Here the chosen .hdr or .exr is hung on the materials themselves,
     as material.envMap, which three gives precedence over the scene's own environment.

     Only on glass and on metal. Those are the two kinds of surface whose appearance is reflection: metal has no
     diffuse colour at all, and glass almost none, so swapping what they reflect changes nothing about how they
     are lit. Put the same map on a plaster wall and it would start taking its light from the photograph too,
     and the sun and sky would quietly stop mattering.
  */
  applyReflectMap() {
    const E = this.S.env;
    const tex = E.mode === 'sky' && E.skyReflect ? this.hdriTex : null;
    const k = E.reflectIntensity ?? 1, rot = THREE.MathUtils.degToRad(E.rot || 0);
    let n = 0;
    this.model?.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!m || !m.isMeshStandardMaterial) continue;
        const reflective = m.transmission > 0 || m.userData.glass || m.userData.fastGlass || m.metalness >= 0.5;
        const kept = m.userData.reflectMap;
        if (tex && reflective) {
          if (!kept) m.userData.reflectMap = { ei: m.envMapIntensity };
          if (m.envMap !== tex) { m.envMap = tex; m.needsUpdate = true; }
          m.envMapIntensity = k;
          m.envMapRotation?.set(0, rot, 0);
          n++;
        } else if (kept) {
          // Back to the scene's own environment, with whatever strength the material had before.
          m.envMap = null; m.envMapIntensity = kept.ei ?? 1;
          delete m.userData.reflectMap; m.needsUpdate = true;
        }
      }
    });
    this.reflectCount = n;
    this.requestRender();
  }

  // Sun position, colour, intensity; sky uniforms; moon and stars.
  applySun() {
    const Su = this.S.sun, E = this.S.env;
    let el, az;
    if (E.mode === 'sky') { ({ el, az } = solarPosition(Su.day, Su.hour, Su.lat)); }
    else { el = THREE.MathUtils.degToRad(Su.el); az = THREE.MathUtils.degToRad(Su.az); }
    const north = THREE.MathUtils.degToRad(Su.north);
    const a = az - north;
    const dir = new THREE.Vector3(Math.cos(el) * Math.sin(a), Math.sin(el), -Math.cos(el) * Math.cos(a));
    this.sunDir = dir; this.sunEl = el;
    const elD = THREE.MathUtils.radToDeg(el);
    const cloud = Su.cloud;
    if (E.mode === 'sky') {
      const K = Su.autoColor ? 1900 + 3900 * Math.pow(smooth(-1, 45, elD), 0.75) : Su.temp;
      kelvinToColor(K + cloud * 1200, this.sun.color);
      const vis = smooth(-1.2, 6, elD);
      this.sun.intensity = Su.intensity * 4.4 * vis * (0.38 + 0.62 * smooth(0, 35, elD)) * (1 - 0.88 * cloud);
      for (const s of [this.bgSky, this.envSky]) {
        const u = s.material.uniforms;
        u.sunPosition.value.copy(dir).multiplyScalar(1000);
        u.turbidity.value = this.S.sky.turbidity + cloud * 8; u.rayleigh.value = this.S.sky.rayleigh * (1 - cloud * 0.5);
        u.mieCoefficient.value = this.S.sky.mie + cloud * 0.02; u.mieDirectionalG.value = 0.8;
        u.overcast.value = cloud;
        // Cloud colours in the sky shader's units: sunlit tops take the sun's colour, bases are grey-blue.
        const day = smooth(-6, 8, elD), cl = this.S.sky.clouds;
        u.cloudCover.value = cl;
        u.cloudOffset.value.set(this.S.sky.cloudShift * 60, 11.3);
        u.cloudLight.value.copy(this.sun.color).multiplyScalar(2.8 * day + 0.01).lerp(new THREE.Color(1.6, 1.6, 1.65), cloud * 0.7);
        u.cloudShade.value.setRGB(0.62, 0.68, 0.78).multiplyScalar(1.5 * day * (1 - cloud * 0.3) + 0.006);
        const night = 1 - smooth(-14, 0, elD);
        u.nightColor.value.setRGB(0.0016, 0.0028, 0.0062).multiplyScalar(night * 1.0);
      }
      this.stars.material.opacity = (1 - smooth(-10, -2, elD)) * (1 - this.S.sky.clouds * 0.85) * (1 - cloud);
      this.stars.visible = this.sky.visible && this.stars.material.opacity > 0.01;
      const nightK = 1 - smooth(-6, 2, elD);
      this.moon.intensity = 0.12 * nightK; this.moon.castShadow = false;
      // Opposite the sun, a little higher (so it is up by dusk); the moonlight comes from it.
      const mel = THREE.MathUtils.clamp(-el + 0.15, -0.3, 1.2), ma = a + Math.PI;
      this.moonDir.set(Math.cos(mel) * Math.sin(ma), Math.sin(mel), -Math.cos(mel) * Math.cos(ma));
      this.moon.position.copy(this.moonDir).multiplyScalar(60);
      this.moonDisc.material.opacity = (1 - smooth(-7, 0, elD)) * smooth(-0.03, 0.06, mel) * (1 - 0.9 * cloud) * (1 - this.S.sky.clouds * 0.5);
      this.moonDisc.visible = this.sky.visible && this.moonDisc.material.opacity > 0.01;
      this.envDirty = true;
    } else {
      kelvinToColor(Su.temp, this.sun.color);
      this.sun.intensity = Su.intensity * (E.mode === 'hdri' ? 2.2 : 2.6);
      this.moon.intensity = 0; this.moonDisc.visible = false;
    }
    this.sun.shadow.intensity = 1 - 0.8 * cloud;
    this.sun.castShadow = Su.shadows && this.sun.intensity > 0.01;
    this.sun.visible = this.sun.intensity > 0.0005;
    this.fitShadow();
    this.applyTone();
    this.dispatchEvent(new CustomEvent('sun', { detail: { el: elD, az: THREE.MathUtils.radToDeg(az) } }));
  }

  rebuildEnv() {
    if (this.S.env.mode !== 'sky') return;
    // Ground bounce approximation in the env scene.
    const el = Math.max(0, Math.sin(this.sunEl || 0));
    const g = 0.2 * (this.sun.intensity * el / Math.PI + 0.06);
    this.envGround.material.color.setRGB(g * 1.0, g * 0.96, g * 0.86);
    if (this.envRT) this.envRT.dispose();
    this.skyCubeCam.update(this.renderer, this.bgScene);
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 400);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = this.S.env.intensity;
    // Fog takes its colour from the horizon opposite the sun.
    try {
      const d = this.sunDir.clone(); d.y = 0; d.normalize();
      const look = new THREE.Vector3(-d.z, 0.012, d.x);
      this.horizonCam.position.set(0, 0, 0); this.horizonCam.lookAt(look);
      const prev = this.renderer.getRenderTarget();
      const tm = this.renderer.toneMapping; this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.setRenderTarget(this.horizonRT); this.renderer.render(this.envScene, this.horizonCam);
      this.renderer.setRenderTarget(prev); this.renderer.toneMapping = tm;
      const px = new Float32Array(8 * 8 * 4); this.renderer.readRenderTargetPixels(this.horizonRT, 0, 0, 8, 8, px);
      let r = 0, gg = 0, b = 0; for (let i = 0; i < 64; i++) { r += px[i * 4]; gg += px[i * 4 + 1]; b += px[i * 4 + 2]; }
      if (Number.isFinite(r)) this.scene.fog.color.setRGB(r / 64, gg / 64, b / 64, THREE.LinearSRGBColorSpace);
    } catch (e) { /* float readback unsupported: keep previous fog colour */ }
    this.applyFog();
  }

  applyFog() {
    const sc = this.S.scene;
    const base = this.S.env.mode === 'sky' ? sc.fog : sc.fog * 0.4;
    // Haze is read as a share of the model's own depth rather than an absolute density. FogExp2 falls off as
    // 1 - exp(-(density * distance)^2), so one density that reads well across a site does nothing across a
    // single building: at 0.0028 it is 0.7% at 30 m and 50% at 300 m. The setting now says how much haze there
    // should be at the far side of whatever is loaded, and the density follows from the bounds.
    const fb = this.coreBounds || this.bounds;
    const diag = fb ? THREE.MathUtils.clamp(fb.min.distanceTo(fb.max), 6, 4000) : 300;
    const haze = Math.min(0.95, (base / 0.0028) * 0.13 * (1 + this.S.sun.cloud * 2));
    this.scene.fog.density = Math.sqrt(-Math.log(1 - haze)) / diag;
    if (this.S.env.mode !== 'sky') this.scene.fog.color.set(this.S.env.mode === 'studio' ? this.S.env.bgColor : '#9aa3ab');
    this.requestRender();
  }

  fitShadow() {
    const b = this.shadowBounds;
    const c = b ? b.center : new THREE.Vector3(), r = b ? b.radius : 30;
    const dir = this.sunDir || new THREE.Vector3(0.5, 0.7, 0.4);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(dir, r * 2.2);
    const cam = this.sun.shadow.camera;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 0.5; cam.far = r * 4.5;
    cam.updateProjectionMatrix();
    SHARED.shadowRange.value = cam.far - cam.near; // depth range of the sun shadow map, used by translucency
    this.sun.shadow.normalBias = Math.max(0.01, r / 1500);
    this.applyPenumbra?.();
    this.sun.target.updateMatrixWorld(); this.sun.updateMatrixWorld();
    this.shadowsDirty();
  }

  // ---------- Model ----------
  async setModel(obj, opts = {}) {
    this.clearModel();
    this.modelInfo = { name: opts.name || obj.name || 'Model', isDemo: !!opts.isDemo, format: opts.format || '', file: opts.file || '' };
    this.unit = opts.unit || 1; this.upZ = !!opts.upZ;
    this.pivot.add(obj);
    this.model = obj;
    this.demoUpdate = opts.update || null;
    if (opts.animations && opts.animations.length) {
      const mixer = new THREE.AnimationMixer(obj);
      opts.animations.forEach((a) => mixer.clipAction(a).play());
      this.mixers.push(mixer);
    }
    const maxAniso = textureSharpness(this.renderer);
    obj.traverse((o) => {
      if (o.isMesh) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const see = mats.some(isSeeThrough);
        if (o.castShadow === false && o.userData.demo) { /* keep authored */ } else o.castShadow = !see;
        o.receiveShadow = true;
        for (const m of mats) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) if (m[k]) m[k].anisotropy = maxAniso;
        if (!o.isSkinnedMesh && o.geometry && !o.geometry.boundsTree) { try { o.geometry.computeBoundsTree(); } catch (e) { /* non-indexable */ } }
      }
    });
    if (!opts.lights) {
      const found = [];
      obj.traverse((o) => { if (o.isLight && !o.isAmbientLight && !o.isHemisphereLight) found.push(o); });
      // A light's reach and brightness are not carried by the transform that scales the model, so a fitting
      // authored in millimetres would otherwise keep a 3000-metre reach. Both follow the unit: the reach is a
      // length, and the brightness has to rise with the square of it to light the same surfaces as before.
      const u = this.unit || 1;
      for (const l of found) {
        l.userData.group = l.userData.group || 'Interior'; l.name = l.name || 'Light'; l.castShadow = false;
        if (u !== 1 && !l.isDirectionalLight) {
          if (l.distance) l.distance *= u;
          if (l.isPointLight || l.isSpotLight) l.intensity *= u * u;
        }
        this.lights.push(l);
      }
    }
    if (opts.lights) for (const l of opts.lights) { this.lights.push(l); l.parent?.remove(l); this.pivot.add(l); if (l.target) this.pivot.add(l.target); }
    if (!opts.isDemo) this.normalize(); else { this.pivot.position.set(0, 0, 0); this.pivot.scale.setScalar(1); this.pivot.rotation.set(0, 0, 0); }
    this.modelRoot.updateMatrixWorld(true);
    this.applyGlass();
    this.applyEnvLight();
    this.computeBounds();
    this.applySection();
    this.applyInteriorLights();
    this.updateGround();
    this.shadowsDirty();
    this.requestRender(4);
    this.dispatchEvent(new CustomEvent('model', { detail: this.modelInfo }));
  }

  clearModel() {
    clearTimeout(this.capTimer); this.caps?.clear();
    this.mixers.length = 0;
    this.demoUpdate = null;
    for (const l of this.lights) { l.parent?.remove(l); if (l.target) l.target.parent?.remove(l.target); l.dispose?.(); }
    this.lights = [];
    while (this.pivot.children.length) {
      const c = this.pivot.children[0];
      this.pivot.remove(c);
      c.traverse((o) => {
        if (o.geometry) { o.geometry.disposeBoundsTree?.(); o.geometry.dispose(); }
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
          for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose();
          m.dispose();
        });
      });
    }
    this.model = null;
  }

  normalize() {
    const p = this.pivot;
    p.position.set(0, 0, 0); p.rotation.set(this.upZ ? -Math.PI / 2 : 0, 0, 0);
    // Mirroring is given in view axes (left-right, up-down, front-back); with Z up the file's Y and Z swap roles.
    const [fx, fy, fz] = (this.S.scene.flip || []).map((f) => (f ? -1 : 1));
    p.scale.set(this.unit * fx, this.unit * (this.upZ ? fz : fy), this.unit * (this.upZ ? fy : fz));
    p.updateMatrixWorld(true);
    // Objects placed into the model (props.js) keep their own size and do not move the model's centre.
    const placed = this.model.children.filter((c) => c.userData.prop);
    for (const c of placed) this.model.remove(c);
    const box = new THREE.Box3().setFromObject(this.model, true);
    for (const c of placed) this.model.add(c);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    p.position.set(-c.x, -box.min.y, -c.z);
    p.updateMatrixWorld(true);
  }

  setUnits(scale, upZ, fit = true) {
    this.unit = scale; this.upZ = upZ;
    if (!this.modelInfo?.isDemo) this.normalize();
    this.modelRoot.updateMatrixWorld(true);
    this.computeBounds(); this.updateGround(); this.applySection(); this.shadowsDirty();
    if (fit) this.fitView(true);
    this.dispatchEvent(new CustomEvent('model', { detail: this.modelInfo }));
  }

  computeBounds() {
    const box = new THREE.Box3(), core = new THREE.Box3(), tmp = new THREE.Box3();
    let tris = 0, verts = 0, meshes = 0;
    const mats = new Set(), texs = new Set();
    this.model?.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry;
      const vc = g.attributes.position.count, inst = o.isInstancedMesh ? o.count : 1;
      verts += vc * inst; tris += (g.index ? g.index.count / 3 : vc / 3) * inst;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { mats.add(m); for (const k in m) if (m[k] && m[k].isTexture) texs.add(m[k].source || m[k]); });
      if (o.userData.isGround || o.userData.noShadowBounds) return;
      tmp.setFromObject(o); box.union(tmp);
      if (!o.userData.landscape) core.union(tmp);
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
    this.bounds = box;
    this.coreBounds = core.isEmpty() ? box : core;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    this.shadowBounds = { center: sphere.center, radius: Math.max(2, sphere.radius * 1.05) };
    const size = box.getSize(new THREE.Vector3());
    Object.assign(this.modelInfo, { tris: Math.round(tris), verts, meshes, materials: mats.size, textures: texs.size, size });
    const R = sphere.radius;
    this.camera.near = Math.max(0.02, Math.min(0.1, R * 0.002));
    this.controls.minDistance = Math.max(0.05, this.camera.near * 1.6); // never close enough to clip into a surface
    this.camera.far = Math.max(6000, R * 80);
    this.sky.scale.setScalar(this.camera.far * 1.1);
    this.controls.maxDistance = R * 12;
    this.fitShadow();
  }

  updateGround() {
    const G = this.S.ground, E = this.S.env;
    const own = !!this.model && this.model.getObjectByProperty && (() => { let f = false; this.model.traverse((o) => { if (o.userData.isGround) f = true; }); return f; })();
    let type = G;
    if (G === 'auto') type = own ? 'none' : (E.mode === 'sky' ? 'lawn' : E.mode === 'hdri' && E.bg === 'grounded' ? 'none' : 'shadow');
    const gm = this.groundMesh;
    gm.visible = type !== 'none';
    if (!gm.visible) { this.requestRender(); return; }
    if (this.groundType !== type) {
      if (gm.material && gm.material !== this.shadowMat) gm.material.dispose();
      if (type === 'shadow') gm.material = this.shadowMat || (this.shadowMat = new THREE.ShadowMaterial({ opacity: 0.38 }));
      else gm.material = groundShader(makeMaterial(type === 'lawn' ? 'grass' : type === 'pavers' ? 'pavers' : 'concrete'), { antiTile: type === 'lawn', fade: {} });
      this.groundType = type;
    }
    // A finite site disc around the model that fades into the horizon, never an infinite plane.
    const c = this.coreBounds ? this.coreBounds.getCenter(new THREE.Vector3()) : new THREE.Vector3();
    const R = Math.max(25, (this.shadowBounds?.radius || 15) * 2.6);
    gm.scale.set(R, 1, R);
    gm.position.set(c.x, (+this.S.groundY || 0) - 0.002, c.z);
    if (type !== 'shadow') {
      const tile = gm.material.userData.tile || 3;
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) if (gm.material[k]) gm.material[k].repeat.set(2 * R / tile, 2 * R / tile);
      const f = gm.material.userData.fadeUniform; if (f) f.value.set(c.x, c.z, R * 0.55, R);
    }
    this.requestRender();
  }

  applyGlass() {
    const fast = this.S.cam.glass !== 'refractive';
    this.model?.traverse((o) => {
      if (!o.isMesh) return;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { if ((setFastGlass(m, fast) && fast) || m.userData.waterOn) o.castShadow = false; });
    });
    this.applyReflectMap();
    if (this.reflectBuf) this.reflectBuf.dirty = true;
    this.shadowsDirty();
  }

  // Where the cut sits along its axis (the horizontal cut keeps its own 'height' setting).
  sectionPos() { const s = this.S.section; return s.axis === 'y' || !s.axis ? s.height : s[s.axis] || 0; }
  // The direction the cut faces: straight up for a plan cut; for Front and Side, level, and turned about the
  // vertical by the chosen angle. The cut's position is measured along this direction.
  sectionDir(axis = this.S.section.axis || 'y', deg = axis === 'x' ? this.S.section.ax : this.S.section.az) {
    if (axis === 'y') return new THREE.Vector3(0, 1, 0);
    const a = THREE.MathUtils.degToRad(deg || 0);
    return axis === 'z' ? new THREE.Vector3(Math.sin(a), 0, Math.cos(a)) : new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
  }
  // How far the building reaches along a direction: [from, to].
  spanAlong(dir) {
    const b = this.bounds; if (!b) return [0, 5];
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 8; i++) { const d = (i & 1 ? b.max.x : b.min.x) * dir.x + (i & 2 ? b.max.y : b.min.y) * dir.y + (i & 4 ? b.max.z : b.min.z) * dir.z; lo = Math.min(lo, d); hi = Math.max(hi, d); }
    return [lo, hi];
  }
  applySection() {
    const s = this.S.section, sign = s.flip ? 1 : -1;
    // The plane keeps the side its normal points to: by default everything beyond the cut is removed.
    this.sectionPlane.normal.copy(this.sectionDir()).multiplyScalar(sign);
    this.sectionPlane.constant = -sign * this.sectionPos();
    const planes = s.on ? (this.sectionPlanes || (this.sectionPlanes = [this.sectionPlane])) : null;
    // The AO pass draws the scene with its own material: cut it too, or the removed part leaves its shading behind.
    // (Its plane sits a hair beyond the cut, so the solid faces lying exactly on the cut are kept.)
    if (!this.sectionPlaneFx) this.sectionPlaneFx = new THREE.Plane();
    this.sectionPlaneFx.copy(this.sectionPlane).constant += 0.003;
    const fxPlanes = s.on ? (this.sectionFx || (this.sectionFx = [this.sectionPlaneFx])) : null;
    if (this.gtao) { const nm = this.gtao.normalMaterial; if (nm.clippingPlanes !== fxPlanes) { nm.clippingPlanes = fxPlanes; nm.needsUpdate = true; } }
    if (this.renderPass?.overrideMaterial) this.renderPass.overrideMaterial.clippingPlanes = fxPlanes;
    this.buildCapsSoon();
    this.dispatchEvent(new Event('section')); // others that follow the cut (the grass)
    this.model?.traverse((o) => {
      if (!o.isMesh || o.userData.noSection) return; // the model's own ground is cut like everything else
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { if (m.clippingPlanes !== planes) { m.clippingPlanes = planes; m.clipShadows = true; m.needsUpdate = true; } });
    });
    this.shadowsDirty();
  }

  // Light budget: three.js shades every visible light for every pixel. Models with many fixtures are kept to
  // the N most significant lights per type near the camera. The count per type stays constant while moving,
  // so swapping which lights are active never forces a shader recompile.
  cullLights() {
    const now = performance.now();
    if (!this.lightsDirty && now - (this.lastCull || 0) < 250) return;
    this.lightsDirty = false; this.lastCull = now;
    const B = this.S.cam.lightBudget > 0 ? this.S.cam.lightBudget : Infinity;
    const cam = this.camera.position, wp = new THREE.Vector3(), byType = {};
    for (const l of this.lights) {
      const k = l.isSpotLight ? 'spot' : l.isRectAreaLight ? 'rect' : l.isPointLight ? 'point' : 'other';
      (byType[k] ||= []).push(l);
    }
    let active = 0;
    for (const [k, arr] of Object.entries(byType)) {
      const on = arr.filter((l) => l.userData.on !== false);
      if (k === 'other' || on.length <= B) { arr.forEach((l) => (l.visible = l.userData.on !== false)); active += on.length; continue; }
      for (const l of on) { l.getWorldPosition(wp); l.userData._score = (l.intensity || 0) / Math.max(0.25, wp.distanceToSquared(cam)); }
      on.sort((a, b) => b.userData._score - a.userData._score);
      const keep = new Set(on.slice(0, B));
      arr.forEach((l) => (l.visible = keep.has(l)));
      active += keep.size;
    }
    this.activeLights = active;
  }

  // How far a lamp should reach. A glTF light with no range set arrives with distance 0, which in three means
  // no cutoff at all: a bright fitting then lights every surface in the building, faintly but everywhere, and
  // the model looks flat and washed. Physically the light never does reach zero, so a line has to be drawn
  // somewhere; it is drawn where the lamp stops making a visible difference. With inverse-square falloff that
  // is sqrt(intensity / floor), so a brighter lamp reaches further on its own.
  //
  // Lights that came out of the file with a range of their own keep it: the person who built the model said
  // what they wanted.
  lightReach(l) {
    const I = l.userData.baseIntensity ?? l.intensity ?? 0;
    const floor = 0.4;                        // an ordinary room fitting lands at a few metres, a flood at twenty
    return THREE.MathUtils.clamp(Math.sqrt(Math.max(0, I) / floor), 0.8, 30);
  }
  boundLights() {
    const k = this.S.scene.reach ?? 1;
    for (const l of this.lights) {
      if (!l.isPointLight && !l.isSpotLight) continue;
      if (l.userData.baseDistance === undefined) l.userData.baseDistance = l.distance || 0;
      // A range the file gave is left alone, slider and all: it is a decision somebody made about this model.
      // Only the lights that arrived with no range at all are given one, and only those follow the slider.
      l.distance = l.userData.baseDistance || this.lightReach(l) * k;
    }
    this.requestRender();
  }

  applyInteriorLights() {
    const sc = this.S.scene;
    const sunEl = THREE.MathUtils.radToDeg(this.sunEl ?? 0.6);
    const extOn = sc.exterior === 'on' || (sc.exterior === 'auto' && sunEl < 4);
    for (const l of this.lights) {
      const g = l.userData.group || 'Interior';
      const on = g === 'Exterior' ? extOn : sc.interior;
      if (l.userData.baseIntensity === undefined) l.userData.baseIntensity = l.intensity;
      l.userData.on = on && l.userData.enabled !== false;
      l.intensity = l.userData.baseIntensity * sc.dim;
    }
    this.model?.traverse((o) => {
      if (!o.isMesh) return;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
        if (!m.userData.interiorLight) return;
        if (m.userData.baseEmissive === undefined) m.userData.baseEmissive = m.emissiveIntensity;
        m.emissiveIntensity = sc.interior ? m.userData.baseEmissive * sc.dim : 0.02;
      });
    });
    this.boundLights();
    this.lightsDirty = true;
    this.requestRender();
  }

  // ---------- Camera ----------

  // Perspective or orthographic. Architects read a building in parallel projection - an elevation has no
  // vanishing point, and a plan read off a perspective view measures wrong - so the viewer can switch, while
  // everything else in the app goes on working: the orthographic camera is given the matching perspective's
  // field of view as a plain property, which is what the measuring tool, the depth of field and the fire's
  // sprite sizing read to work out how large a metre is on screen at the distance being looked at.
  setProjection(kind) {
    const want = kind === 'ortho' ? 'ortho' : 'perspective';
    if (this.projection === want) return;
    this.projection = want;
    const old = this.camera, t = this.controls.target;
    const dist = Math.max(0.2, old.position.distanceTo(t));
    const el = this.renderer.domElement, aspect = (el.clientWidth || 1) / (el.clientHeight || 1);
    let cam;
    if (want === 'ortho') {
      // The frustum is set so the view fills the frame exactly as the perspective one did at the point being
      // looked at. Nothing jumps at the moment of the switch; only the vanishing point goes.
      const fov = old.fov ?? 50;
      const halfH = Math.tan(THREE.MathUtils.degToRad(fov) / 2) * dist, halfW = halfH * aspect;
      cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, -2000, 8000);
      cam.fov = fov; cam.aspect = aspect; cam.baseHalfH = halfH;
    } else {
      cam = new THREE.PerspectiveCamera(old.fov ?? 50, aspect, 0.05, 6000);
      // Coming back, the zoom the orthographic view was left at becomes a distance, so the framing holds.
      const halfH = (old.baseHalfH ?? 1) / (old.zoom || 1);
      const back = halfH / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
      cam.position.copy(t).addScaledVector(old.position.clone().sub(t).normalize(), back);
    }
    if (want === 'ortho') cam.position.copy(old.position);
    cam.quaternion.copy(old.quaternion);
    cam.layers.mask = old.layers.mask;
    cam.up.copy(old.up);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    this.camera = cam;
    this.controls.object = cam;
    this.controls.update();
    // Every pass that draws the scene holds its own reference to the camera.
    if (this.renderPass) this.renderPass.camera = cam;
    if (this.gtao) { this.gtao.camera = cam; }
    if (this.outline) this.outline.renderCamera = cam;
    if (this.bokeh) this.bokeh.camera = cam;
    if (this.ssr) this.ssr.camera = cam;
    this.resize();
    this.shadowsDirty(); this.requestRender();
    this.dispatchEvent(new CustomEvent('projection', { detail: { kind: want } }));
  }

  fitView(instant = false) {
    const b = this.coreBounds || this.bounds; if (!b) return;
    const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
    const R = s.length() * 0.5 || 1;
    const fv = THREE.MathUtils.degToRad(this.camera.fov), fh = 2 * Math.atan(Math.tan(fv / 2) * this.camera.aspect);
    const dist = (R / Math.sin(Math.min(fv, fh) / 2)) * 0.92;
    const dir = new THREE.Vector3(0.62, 0.32, 0.72).normalize();
    const target = c.clone(); target.y = Math.min(c.y, s.y * 0.4);
    this.flyTo({ pos: target.clone().addScaledVector(dir, dist).toArray(), target: target.toArray() }, instant ? 0 : 1.1);
  }

  getView() {
    return { pos: this.camera.position.toArray().map((v) => +v.toFixed(3)), target: this.controls.target.toArray().map((v) => +v.toFixed(3)), focal: this.S.cam.focal };
  }

  flyTo(view, dur = 1.2) {
    const from = { p: this.camera.position.clone(), t: this.controls.target.clone(), f: this.S.cam.focal };
    const to = { p: new THREE.Vector3().fromArray(view.pos), t: new THREE.Vector3().fromArray(view.target), f: view.focal || this.S.cam.focal };
    if (this.flight) this.flight.cancel = true;
    // People who ask their system for less motion get the new view at once instead of a camera flight.
    if (dur <= 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.camera.position.copy(to.p); this.controls.target.copy(to.t); this.S.cam.focal = to.f; this.applyFocal(); this.controls.update(); this.requestRender(); return Promise.resolve();
    }
    const fl = (this.flight = { cancel: false });
    this.setAnimating('fly', true);
    // Arc slightly upward when the path is long, so we don't skim through geometry.
    const lift = Math.min(6, from.p.distanceTo(to.p) * 0.12);
    return new Promise((res) => {
      const t0 = performance.now();
      const step = () => {
        if (fl.cancel) { this.setAnimating('fly', false); return res(); }
        let k = Math.min(1, (performance.now() - t0) / (dur * 1000));
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        this.camera.position.lerpVectors(from.p, to.p, e); this.camera.position.y += Math.sin(Math.PI * e) * lift * (to.p.y < 3 && from.p.y < 3 ? 0 : 1);
        this.controls.target.lerpVectors(from.t, to.t, e);
        this.S.cam.focal = from.f + (to.f - from.f) * e; this.applyFocal();
        this.markMotion(); this.requestRender();
        if (k < 1) requestAnimationFrame(step); else { this.setAnimating('fly', false); this.dispatchEvent(new Event('flyend')); res(); }
      };
      step();
    });
  }

  // ---------- Picking ----------
  raycaster = new THREE.Raycaster();
  ndc(x, y) { const r = this.renderer.domElement.getBoundingClientRect(); return new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1); }
  // Re-seat the orbit point straight ahead at the depth of the surface under the cursor (looking through glass),
  // so the next zoom step moves a fraction of that distance. Keeps the view direction unchanged.
  zoomPivot(x, y, zoomIn) {
    if (!this.model) return;
    const C = this.controls, cam = this.camera;
    const hit = this.pick(x, y, { throughGlass: true });
    const fwd = C.target.clone().sub(cam.position), cur = fwd.length();
    if (!(cur > 1e-6)) return;
    fwd.divideScalar(cur);
    const b = this.coreBounds || this.bounds, dc = b ? cam.position.distanceTo(b.getCenter(new THREE.Vector3())) : cur;
    if (!zoomIn && dc >= C.maxDistance) return false;
    let rad = zoomIn ? (hit ? hit.distance : Math.max(cur, dc * 0.2, 1)) : Math.max(cur, hit ? hit.distance : 0, dc * 0.15, 0.5);
    rad = THREE.MathUtils.clamp(rad, C.minDistance * 1.05, C.maxDistance * 0.98);
    C.target.copy(cam.position).addScaledVector(fwd, rad);
  }

  pick(clientX, clientY, { includeGround = true, all = false, throughGlass = false } = {}) {
    // Re-derive the camera matrices exactly as they were for the last rendered frame (the verticals lens shift
    // is applied at render time, while orbit controls keep turning the camera back between renders).
    this.applyVerticals();
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.camera);
    this.raycaster.firstHitOnly = !all;
    const targets = [this.modelRoot]; if (includeGround && this.groundMesh.visible) targets.push(this.groundMesh);
    if (this.capTargets) targets.push(this.capTargets);   // measuring: the cut faces are surfaces too
    const hits = this.raycaster.intersectObjects(targets, true).filter((h) => h.object.visible && this.visibleChain(h.object) && !this.clipped(h.point, h.object)
      && !(throughGlass && isSeeThrough(Array.isArray(h.object.material) ? h.object.material[h.face?.materialIndex ?? 0] : h.object.material)));
    this.raycaster.firstHitOnly = true;
    return all ? hits : hits[0] || null;
  }
  // The nearest surface in front of the pointer, for measuring. Two things make the fast path above answer
  // with a face further back. It asks the BVH for one hit per mesh, so when that single hit is the one the
  // filter drops - clipped by the section, or on a hidden child - the whole mesh leaves the running and the
  // answer becomes whatever stands behind it; gathering every hit along the ray keeps the rest of that mesh
  // in play. And the faces drawn on a section cut live outside the picked hierarchy, so without them a cut
  // face is not a surface at all and the ray carries on through the wall.
  pickSurface(clientX, clientY) {
    const caps = this.caps?.group;
    const on = caps && caps.visible && caps.children.length;
    if (on) this.capTargets = caps;
    const hit = this.pick(clientX, clientY, { all: true })[0] || null;
    this.capTargets = null;
    return hit;
  }
  visibleChain(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }
  clipped(p, o) { return this.S.section.on && this.sectionPlane.distanceToPoint(p) < -1e-3 && !(o && o.userData.noSection); }
  // Solid faces on the cut (section.js). Rebuilt shortly after the cut stops moving.
  buildCapsSoon(delay = 140) {
    if (!this.caps) this.caps = new SectionCaps(this);
    this.caps.hatch.value = this.S.section.hatched === true ? 1 : 0;
    clearTimeout(this.capTimer);
    const s = this.S.section;
    if (!s.on || s.caps === false || !this.model) { this.caps.clear(); this.requestRender(); return; }
    this.caps.group.visible = false; // never show the old faces at a new position
    this.capTimer = setTimeout(() => {
      this.modelRoot.updateMatrixWorld(true);
      this.caps.build(this.sectionPlane);
      this.caps.group.visible = true;
      this.shadowsDirty();
    }, delay);
  }
  rayHit(origin, dir, far = Infinity, { skipGlass = false } = {}) {
    const rc = this.raycaster; rc.set(origin, dir); rc.far = far; rc.firstHitOnly = !skipGlass && !this.passPlants;
    let leafFloor = null;
    const hits = rc.intersectObjects([this.modelRoot, this.groundMesh], true).filter((h) => {
      const m = Array.isArray(h.object.material) ? h.object.material[h.face?.materialIndex ?? 0] : h.object.material;
      if (!this.visibleChain(h.object) || h.object.userData.noCollide || m?.visible === false || this.clipped(h.point, h.object) || (skipGlass && isSeeThrough(m))) return false;
      if (this.passPlants && isPlantHit(h)) { if (!leafFloor && dir.y < -0.7 && upFacing(h)) leafFloor = h; return false; }
      return true;
    });
    rc.far = Infinity; rc.firstHitOnly = true;
    // Looking down with nothing solid below but a plant's upward face: stand on it rather than fall forever.
    return hits[0] || leafFloor || null;
  }
  /* Is the camera under a roof?

     One ray straight up used to decide this, and the answer moved on its own while nothing did: whatever
     happens to be overhead reads as a ceiling - a placed lamp, a figure walking past, a leaf - and anything
     that hides, is clipped by a section or is rebuilt stops reading as one. The answer sets how strong the
     ambient occlusion is and now how the room is exposed, so a flickering answer quietly brightens and dims
     the room; worse, each change asks for another frame, which stops the still image ever settling.

     So: five rays instead of one, spread off the vertical, and only the building is counted - not what has
     been put inside it, and not what grows outside it. A room answers five; under a tree, none. */
  isShell(obj) {
    for (let n = obj; n; n = n.parent) {
      if (n.userData?.prop) return false;              // something placed in the room, not the room
      const nm = (n.name || '').toLowerCase();
      if (nm === '__walker' || nm.includes('canopy') || nm.includes('tree') || nm.includes('plant') || nm.includes('leaf')) return false;
    }
    return true;
  }
  // How much of the sky is blocked overhead, 0 to 1. What counts is a surface facing down at you: a ceiling,
  // a soffit, the underside of a floor above. Ground seen from beneath - the site sits above the lower floor
  // of a house cut into a slope - faces up and is not a roof, which is what used to put the camera "inside"
  // while it stood in the garden.
  insideFrac(pos = this.camera.position) {
    let hits = 0;
    for (const d of INSIDE_RAYS) {
      const h = this.rayHit(pos, d, 30);
      if (!h || !this.isShell(h.object) || h.object === this.groundMesh) continue;
      const n = h.face?.normal;
      if (n) { _v3a.copy(n).applyNormalMatrix(_nm3.getNormalMatrix(h.object.matrixWorld)); if (_v3a.y > 0.25) continue; }
      hits++;
    }
    return hits / INSIDE_RAYS.length;
  }
  isInterior(pos = this.camera.position) { return this.insideFrac(pos) >= 0.6; }

  /* Inside or out, held steady, and eased.

     Sampled a few times a second rather than every frame - it is five raycasts - and it takes a clear verdict
     to change its mind: three rays of five to call it inside, and it stays inside until fewer than two answer.
     A doorway would otherwise sit on the threshold and flip with every step. insideK is that answer eased, so
     whatever reads it changes over a moment rather than in one frame, and it snaps at the ends so it stops
     asking for frames once it has arrived. */
  insideEase(dt) {
    if (!this.model) return;
    this.insT = (this.insT || 0) - dt;
    if (this.insT <= 0) {
      this.insT = 0.35;
      // Every so often the rays all come back empty with nothing having moved - a section's caps being rebuilt,
      // a bounds tree going down and up again - and one such sample would swing the room's whole exposure. The
      // verdict is the middle of the last three readings, so a single blank one is outvoted and a real change
      // still carries in under a second.
      const h = this.insH || (this.insH = []);
      h.push(this.insideFrac());
      if (h.length > 3) h.shift();
      const f = [...h].sort((a, b) => a - b)[h.length >> 1];
      this.inside = this.inside ? f >= 0.4 : f >= 0.6;
    }
    const want = this.inside ? 1 : 0, k = this.insideK || 0;
    if (k === want) return;
    this.insideK = Math.abs(want - k) < 0.02 ? want : k + (want - k) * Math.min(1, dt * 2.2);
    this.applyTone();
    // The windows and the sky's share are no longer applied from here: portals.update(dt), which runs every
    // frame just below this in the loop, owns both. Doing it here as well would be the same work twice, and
    // this path stops running the moment the ease settles - which was how the lit windows ended up pinned to
    // wherever the camera stood when it crossed the threshold.
  }
  project(v) {
    const p = v.clone().project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * this.width, y: (-p.y * 0.5 + 0.5) * this.height, behind: p.z > 1 };
  }

  // ---------- Render modes ----------
  setRenderMode(mode) {
    this.renderMode = mode;
    if (this.savedMats) { for (const [o, m] of this.savedMats) o.material = m; this.savedMats = null; }
    this.renderPass.overrideMaterial = null;
    this.gtao.output = GTAOPass.OUTPUT.Default;
    const sec = this.S.section.on ? (this.sectionFx || [this.sectionPlane]) : null;
    if (mode === 'clay') this.renderPass.overrideMaterial = new THREE.MeshStandardMaterial({ color: 0xf2efe9, roughness: 0.85, clippingPlanes: sec });
    else if (mode === 'normals') this.renderPass.overrideMaterial = new THREE.MeshNormalMaterial({ clippingPlanes: sec });
    else if (mode === 'wire') this.renderPass.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0xd9b26f, wireframe: true, clippingPlanes: sec });
    else if (mode === 'ao') this.gtao.output = GTAOPass.OUTPUT.Denoise;
    else if (mode === 'albedo') {
      this.savedMats = new Map();
      const cache = new Map();
      this.model?.traverse((o) => {
        if (!o.isMesh) return;
        this.savedMats.set(o, o.material);
        const conv = (m) => {
          if (!cache.has(m)) {
            const r = m.isMeshPhysicalMaterial ? realProps(m) : m, glass = isSeeThrough(m);
            cache.set(m, new THREE.MeshBasicMaterial({ color: r.color || 0xffffff, map: m.map || null, transparent: glass || r.transparent, opacity: glass ? 0.25 : r.opacity, depthWrite: !glass, side: m.side }));
          }
          return cache.get(m);
        };
        o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
      });
    }
    this.fastScene.overrideMaterial = this.renderPass.overrideMaterial;
    this.sky.visible = mode === 'final' || mode === 'albedo' || mode === 'ao' ? (this.S.env.mode === 'sky' && this.S.env.bg !== 'color') : false;
    this.stars.visible = this.sky.visible && this.stars.material.opacity > 0.01;
    if (mode !== 'final' && mode !== 'albedo') this.scene.background = this.scene.background?.isColor ? this.scene.background : new THREE.Color('#2a2f34');
    else if (mode === 'final') this.applyEnv();
    this.shadowsDirty();
  }

  // ---------- Capture ----------
  async capture({ width, height, format = 'png', transparent = false, quality = 0.95 }) {
    const r = this.renderer, c = this.composer;
    const prev = { w: this.width, h: this.height, pr: r.getPixelRatio(), bg: this.scene.background, sky: this.sky.visible, stars: this.stars.visible, moon: this.moonDisc.visible, ground: this.groundMesh.visible, bloom: this.bloom.enabled, grounded: this.grounded?.visible };
    const big = width * height > 4.2e6;
    this.lastMotion = 0; this.setMotionMode(false);
    if (this.envDirty) { this.envDirty = false; this.rebuildEnv(); }
    try {
      if (big) { for (const t of [c.renderTarget1, c.renderTarget2]) { t.samples = 0; t.dispose(); } }
      r.setPixelRatio(1); r.setSize(width, height, false);
      c.setPixelRatio(1); c.setSize(width, height);
      this.lens.uniforms.resolution.value.set(width, height);
      this.camera.aspect = width / height;
      if (this.camera.isOrthographicCamera) {
        const hh = this.camera.baseHalfH ?? 1, hw = hh * this.camera.aspect;
        this.camera.left = -hw; this.camera.right = hw; this.camera.top = hh; this.camera.bottom = -hh;
      }
      if (transparent) {
        this.scene.background = null; this.sky.visible = false; this.stars.visible = false; this.moonDisc.visible = false; this.groundMesh.visible = false; this.bloom.enabled = false;
        if (this.grounded) this.grounded.visible = false;
        r.setClearColor(0x000000, 0);
      }
      this.renderer.shadowMap.needsUpdate = true;
      this.dispatchEvent(new CustomEvent('beforeRender', { detail: { dt: 0 } }));
      this.applyVerticals();
      this.renderMirror();
      this.composer.render(0);
      const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
      const blob = await new Promise((res) => r.domElement.toBlob(res, mime, quality));
      return blob;
    } finally {
      this.scene.background = prev.bg; this.sky.visible = prev.sky; this.stars.visible = prev.stars; this.moonDisc.visible = prev.moon; this.groundMesh.visible = prev.ground; this.bloom.enabled = prev.bloom;
      if (this.grounded) this.grounded.visible = prev.grounded ?? true;
      r.setClearColor(0x000000, 0);
      this.resize();
      this.renderFrame(0);
    }
  }
}

const _n = new THREE.Vector3();
function upFacing(h) {
  if (!h.face) return false;
  _n.copy(h.face.normal).transformDirection(h.object.matrixWorld);
  return Math.abs(_n.y) > 0.5;
}
