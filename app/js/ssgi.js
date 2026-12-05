/* Screen-space indirect light, by visibility bitmask.

   What this replaces and why
   -------------------------
   The bounce pass before this one fired a single ray in the mirror direction, took the first thing it hit, and
   *multiplied* that colour into the pixel. Multiplying avoids needing to know the surface's own albedo - a
   post-processing pass only sees the finished, lit pixel - but it has a flaw the old pass documented and could
   not escape: a surface in shade is dark, so it receives almost no bounce, when bounced light is precisely what
   lifts a shadow in life. Interiors stayed dark however the strength was set, because dark times anything is
   dark.

   This gathers the hemisphere instead of one direction, and *adds* what it gathers, scaled by the receiving
   surface's own albedo, read from a buffer rendered for the purpose. Added light can lift a shadow; multiplied
   light cannot. That single change is the difference between a room that reads as lit and one that reads as
   painted.

   How the gathering works (SSILVB)
   --------------------------------
   Ported from three.js's SSGINode, itself a port of cdrinmatane's SSRT3, from "Screen Space Indirect Lighting
   with Visibility Bitmask". The idea is neat: a slice is a plane through the pixel containing the view
   direction. Walk outwards along that slice in screen space, and keep a 32-bit word in which each bit is an
   angular sector of the half-circle. Each surface met covers a span of sectors - from the angle at which it
   begins to the angle at which its far side, one `thickness` behind it, ends. Only the sectors that were *not
   already* set contribute light, because those are the directions through which this surface can actually be
   seen. OR them in and move on.

   That gives occlusion for free and makes it correct: a wall between the pixel and a bright floor sets those
   sectors first, so the floor behind it contributes nothing. The old pass had no such test, so light crossed
   walls.

   What it cannot do
   -----------------
   It is screen-space. Light arrives only from surfaces that are actually in frame, so standing with your back
   to a window the window gives nothing - though the sunlit patch of floor it throws usually is in frame, and
   that is the larger part of the bounce anyway. A windowless room still needs the baked daylight. This is the
   near-field: colour bleeding off walls and floors, light turning a corner, shade that has colour in it.

   Cost
   ----
   Half resolution, still frames only, and the sampling is dithered per frame so the refinement pass averages it
   clean - the same arrangement the reflections use. The albedo buffer is redrawn only when the view changes,
   not once per refinement frame, so during a refine it costs nothing.
*/
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// GLSL3: the bitmask needs unsigned integers and bitwise operators, which GLSL ES 1.00 does not have.
const GATHER = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D tDepth, tColor, tNormal;
uniform mat4 proj, projInv;
uniform vec2 res;
uniform float radius, thickness, expFactor, frame, hasNormal;
in vec2 vUv;
out vec4 fragColor;

const float PI = 3.141592653589793;
const float HPI = 1.5707963267948966;
const uint SECTORS = 32u;

// GLSL ES 3.00 has no bitCount - that arrived in 3.10 - so count the bits by halving (SWAR).
uint popcnt(uint x) {
  x = x - ((x >> 1u) & 0x55555555u);
  x = (x & 0x33333333u) + ((x >> 2u) & 0x33333333u);
  x = (x + (x >> 4u)) & 0x0F0F0F0Fu;
  return (x * 0x01010101u) >> 24u;
}

// The acos approximation the GTAO paper uses: the angles here feed a 32-step quantisation, so its error is far
// below one sector and it is markedly cheaper than the real thing, called twice per sample.
float fastAcos(float x) {
  float a = abs(x);
  float r = (-0.156583 * a + HPI) * sqrt(max(0.0, 1.0 - a));
  return x >= 0.0 ? r : PI - r;
}

float dep(vec2 uv) { return texture(tDepth, uv).x; }

vec3 vpos(vec2 uv, float d) {
  vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}

// Normals arrive view-space and packed, from the prepass. Faces pointing away from the camera are flipped:
// double-sided geometry (curtains, thin walls) is in that buffer from whichever side it was drawn.
// With the occlusion pass switched off there is no such buffer, so the normal is taken from the slope of the
// depth picture instead - coarser, and flat-faceted on a curve, but it keeps bounced light working on its own.
vec3 nrmAt(vec2 uv, vec3 p) {
  vec3 n;
  if (hasNormal > 0.5) n = normalize(texture(tNormal, uv).xyz * 2.0 - 1.0);
  else {
    vec2 px = 1.0 / res;
    vec3 dx = vpos(uv + vec2(px.x, 0.0), dep(uv + vec2(px.x, 0.0))) - p;
    vec3 dy = vpos(uv + vec2(0.0, px.y), dep(uv + vec2(0.0, px.y))) - p;
    n = normalize(cross(dx, dy));
  }
  return dot(n, p) > 0.0 ? -n : n;
}

void main() {
  float d0 = dep(vUv);
  if (d0 >= 0.9999) { fragColor = vec4(0.0); return; }

  vec3 P = vpos(vUv, d0);
  vec3 N = nrmAt(vUv, P);
  vec3 V = normalize(-P);

  // The world radius, in pixels, at this depth. proj[1][1] is 1/tan(fovY/2), so this is the usual
  // perspective scale: things that far away shrink by their distance.
  float halfProj = res.y * proj[1][1] * 0.5;
  float pxRadius = clamp(radius * halfProj / max(0.05, -P.z), 2.0, 0.35 * res.y);

  // Per-pixel dither, turned over time. The refinement pass averages successive frames, so what reads as noise
  // in one frame resolves; without the frame term it would be a fixed pattern that averaging cannot remove.
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + frame * 5.588238, vec2(0.06711056, 0.00583715))));
  float rot = fract(frame * 0.6180339887);

  vec3 gi = vec3(0.0);
  float vis = 0.0;

  for (int s = 0; s < SLICES; s++) {
    float ang = (float(s) + rot) * PI / float(SLICES) + ign * PI / float(SLICES);
    vec2 dir2 = vec2(cos(ang), sin(ang));

    // Slice frame: the normal projected into the slice plane, and its signed angle from the view vector. Every
    // horizon angle below is measured against this, which is what tilts the hemisphere onto the surface.
    vec3 dirV = vec3(dir2, 0.0);
    vec3 axis = normalize(cross(dirV, V));
    vec3 projN = N - axis * dot(N, axis);
    float lenN = length(projN);
    vec3 ortho = normalize(dirV - V * dot(dirV, V));
    // sign(), not a ternary. Where the normal is perpendicular to the slice plane - a floor met by a
    // horizontal slice - projN collapses to zero and sign() gives 0, which leaves the hemisphere centred on
    // the view direction. Forcing +1 there instead tilts it a full right angle and the slice returns nothing.
    float signN = sign(dot(ortho, projN));
    float cosN = clamp(dot(projN, V) / max(lenN, 1e-5), -1.0, 1.0);
    float nAng = signN * fastAcos(cosN);

    uint occ = 0u;

    for (int side = 0; side < 2; side++) {
      float sdir = side == 0 ? 1.0 : -1.0;

      for (int i = 0; i < STEPS; i++) {
        // Steps bunch up near the pixel, where detail matters, and spread out further off. One pixel minimum,
        // or the first few steps would all read the pixel we started from.
        float f = (float(i) + ign) / float(STEPS);
        float t = max(float(i) + 1.0, pow(f, expFactor) * pxRadius);
        vec2 suv = vUv + sdir * dir2 * t / res;
        if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) break;

        float sd = dep(suv);
        if (sd >= 0.9999) continue;
        vec3 SP = vpos(suv, sd);
        vec3 delta = SP - P;

        // The far side of what was hit, one thickness further along the view ray: between the two lies the span
        // of directions this surface blocks. Thickness is what lets light pass behind a thin surface.
        vec3 deltaB = delta - V * thickness;
        vec2 fb = vec2(dot(normalize(delta), V), dot(normalize(deltaB), V));
        fb = vec2(fastAcos(fb.x), fastAcos(fb.y));
        fb = clamp((sdir * -fb - nAng + HPI) / PI, 0.0, 1.0);
        fb = sdir >= 0.0 ? fb.yx : fb.xy;

        uint start = min(uint(fb.x * float(SECTORS)), SECTORS - 1u);
        uint width = min(uint(ceil((fb.y - fb.x) * float(SECTORS))), SECTORS);
        if (width == 0u) continue;
        uint bits = (0xFFFFFFFFu >> (SECTORS - width)) << start;

        uint fresh = bits & ~occ;              // only directions not already blocked can deliver light
        occ |= bits;
        uint cnt = popcnt(fresh);
        if (cnt == 0u) continue;

        vec3 L = normalize(delta);
        float ndl = dot(N, L);
        if (ndl <= 0.001) continue;            // behind the receiving surface

        vec3 sc = texture(tColor, suv).rgb;
        if (dot(sc, vec3(0.2126, 0.7152, 0.0722)) <= 0.001) continue;

        // The emitter has to be facing us to send light this way.
        vec3 SN = nrmAt(suv, SP);
        float lndl = max(0.0, dot(SN, -L));
        if (lndl <= 0.001) continue;

        gi += (float(cnt) / float(SECTORS)) * sc * ndl * lndl;
      }
    }
    vis += 1.0 - float(popcnt(occ)) / float(SECTORS);
  }

  float inv = 1.0 / float(SLICES);
  // A single very bright pixel (the sun in a pane, a filament) would otherwise throw a wide tinted blotch
  // across whatever it faces, which no amount of averaging removes. Cap the gathered luminance.
  gi *= inv;
  float lum = dot(gi, vec3(0.2126, 0.7152, 0.0722));
  if (lum > 7.0) gi *= 7.0 / lum;
  fragColor = vec4(gi, vis * inv);
}`;

/* out = direct + albedo * gathered. Added, not multiplied: that is the whole point of the exercise.

   The gathered light is dithered per pixel, so on its own it arrives as noise and only the refinement pass
   averaging successive frames makes it clean. That was shipped relying on the average alone, and it showed:
   for the first second of every still the dither was plainly visible, crawling as it resolved. The reference
   pass has the same problem and says so - without temporal filtering it wants a separate denoise pass - so
   here is that denoise, folded into the composite rather than costing another pass.

   It has to know where the edges are. A plain blur drags bounced light round corners and leaves a halo along
   every silhouette, which looks worse than the noise did. So each tap is weighted by how close its depth is
   to the middle one: light blends freely across a surface and not at all across a step in depth.
*/
const DENOISE = /* glsl */ `
uniform sampler2D tGI, tDepth;
uniform float blurPx, near, far;
uniform vec2 texel;
varying vec2 vUv;

// Window depth to metres, so the tap weights below mean the same thing close up and far away. Comparing raw
// depth values would blur freely in the distance and not at all nearby.
float linZ(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * near * far) / (far + near - z * (far - near));
}

void main() {
  float zc = linZ(texture2D(tDepth, vUv).x);
  vec3 g = vec3(0.0);
  float wsum = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y)) * texel * blurPx;
    float zs = linZ(texture2D(tDepth, vUv + o).x);
    float w = exp(-abs(zs - zc) * 2.0);   // 2 per metre: a half-metre step is already down to a third
    g += texture2D(tGI, vUv + o).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(g / max(wsum, 1e-4), 1.0);
}`;

/* out = direct + albedo * gathered. Added, not multiplied: that is the whole point of the exercise.

   The nine-tap edge-aware filter that cleans up the dither used to live here, in the composite, which runs at
   full resolution - nine colour taps and nine depth taps for every pixel on screen, to blur a buffer that is
   only half that size. At 1440p that is about 33 million texture fetches a frame. It now runs in its own pass
   at half resolution, where the buffer actually lives, and this reads the result once. Same filter, a quarter
   of the taps, and the hardware's bilinear filter does the upsample for free.
*/
const COMPOSITE = /* glsl */ `
uniform sampler2D tDiffuse, tGI, tAlbedo;
uniform float strength;
// The gathered value is a hemisphere average, far below the scale the eye wants added back; the reference
// pass ships a default gain of 10 for the same quantity, so 100% on the slider means that.
const float GI_GAIN = 10.0;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  vec3 g = texture2D(tGI, vUv).rgb;
  vec3 alb = texture2D(tAlbedo, vUv).rgb;
  gl_FragColor = vec4(c.rgb + alb * g * (strength * GI_GAIN), c.a);
}`;

export class SsgiPass extends Pass {
  constructor(viewer) {
    super();
    this.v = viewer; this.needsSwap = true; this.frame = 0;
    this.albedoDirty = true;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.den = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    // The albedo buffer needs its own depth: it is a scene draw, not a full-screen pass.
    this.alb = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.alb.texture.name = 'ssgi.albedo';

    this.gather = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: 'in vec3 position; in vec2 uv; out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: GATHER,
      defines: { SLICES: 2, STEPS: 8 },
      depthTest: false, depthWrite: false,
      uniforms: {
        tDepth: { value: null }, tColor: { value: null }, tNormal: { value: null },
        proj: { value: new THREE.Matrix4() }, projInv: { value: new THREE.Matrix4() },
        res: { value: new THREE.Vector2(1, 1) }, radius: { value: 1.5 },
        thickness: { value: 0.35 }, expFactor: { value: 2 }, frame: { value: 0 }, hasNormal: { value: 0 },
      },
    });
    this.dn = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: DENOISE, depthTest: false, depthWrite: false,
      uniforms: {
        tGI: { value: this.rt.texture }, tDepth: { value: null }, blurPx: { value: 2.6 },
        near: { value: 0.1 }, far: { value: 100 }, texel: { value: new THREE.Vector2() },
      },
    });
    this.comp = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: COMPOSITE, depthTest: false, depthWrite: false,
      uniforms: {
        tDiffuse: { value: null }, tGI: { value: this.den.texture }, tAlbedo: { value: this.alb.texture },
        strength: { value: 1 },
      },
    });
    this.qg = new FullScreenQuad(this.gather);
    this.qd = new FullScreenQuad(this.dn);
    this.qc = new FullScreenQuad(this.comp);

    // One flat stand-in per material, built once and kept: swapping to these for the albedo draw costs a
    // pointer each rather than a shader compile, and MeshBasicMaterial carries skinning and morphs, so people
    // and animals come out in the right pose.
    this.flat = new Map();
  }

  setSize(w, h) {
    const x = Math.max(1, w >> 1), y = Math.max(1, h >> 1);
    this.rt.setSize(x, y); this.den.setSize(x, y); this.alb.setSize(x, y);
    this.gather.uniforms.res.value.set(x, y);
    this.dn.uniforms.texel.value.set(1 / x, 1 / y);
    this.albedoDirty = true;
  }

  quality(q) {
    const d = this.gather.defines;
    const s = q === 'high' ? 2 : 1, n = q === 'high' ? 8 : 6;
    if (d.SLICES !== s || d.STEPS !== n) { d.SLICES = s; d.STEPS = n; this.gather.needsUpdate = true; }
  }

  flatFor(m) {
    let f = this.flat.get(m);
    if (f) return f;
    f = new THREE.MeshBasicMaterial({
      color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
      map: m.map || null,
      vertexColors: !!m.vertexColors,
      transparent: !!m.transparent, opacity: m.opacity ?? 1,
      alphaMap: m.alphaMap || null, alphaTest: m.alphaTest || 0,
      side: m.side, toneMapped: false, fog: false,
    });
    // Glass and water reflect almost nothing diffusely; letting them report white albedo would have every
    // window bouncing light into the room it is lighting.
    if (m.transmission > 0.1 || /glass|glaz|water/i.test(m.name || '')) f.color.multiplyScalar(0.05);
    this.flat.set(m, f);
    return f;
  }

  // Albedo does not change while the camera sits still, so this is drawn once per view and then reused for
  // every refinement frame.
  drawAlbedo(r) {
    const v = this.v, swapped = [];
    v.scene.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      if (o === v.sky || o === v.stars || o.userData.noAO) { swapped.push([o, o.material, true]); o.visible = false; return; }
      const m = o.material;
      if (Array.isArray(m)) { swapped.push([o, m, false]); o.material = m.map((x) => this.flatFor(x)); return; }
      swapped.push([o, m, false]); o.material = this.flatFor(m);
    });
    const bg = v.scene.background; v.scene.background = null;
    const old = r.getRenderTarget();
    // The clear colour belongs to the frame, not to this pass: leaving it black here turned the sky black.
    const cc = r.getClearColor(this._cc || (this._cc = new THREE.Color())).clone(), ca = r.getClearAlpha();
    // Flat materials cannot receive a shadow, so re-filling the shadow maps for this draw is pure waste.
    // Only autoUpdate is touched: switching shadowMap.enabled would change every material's defines and
    // recompile the scene.
    const au = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.alb);
    r.setClearColor(0x000000, 1); r.clear(true, true, false);
    r.render(v.scene, v.camera);
    r.setRenderTarget(old);
    r.setClearColor(cc, ca);
    r.shadowMap.autoUpdate = au;
    v.scene.background = bg;
    for (const [o, m, hid] of swapped) { if (hid) o.visible = true; else o.material = m; }
    this.albedoDirty = false;
  }

  render(r, write, read) {
    const v = this.v, u = this.gather.uniforms, cam = v.camera;
    const nrm = v.gtao && v.gtao.enabled ? v.gtao.normalTexture : null;
    u.tNormal.value = nrm; u.hasNormal.value = nrm ? 1 : 0;
    this.comp.uniforms.strength.value = v.S.fx.bleedStrength ?? 1;
    u.tDepth.value = v.renderPass.rt.depthTexture;
    u.tColor.value = read.texture;
    u.proj.value.copy(cam.projectionMatrix);
    u.projInv.value.copy(cam.projectionMatrixInverse);

    // How far light is taken to carry, read off the model, as the old pass did: a bounce across a plaza is not
    // a bounce. Indoors the useful range is a room's width.
    const b = v.coreBounds || v.bounds;
    u.radius.value = THREE.MathUtils.clamp((b ? b.min.distanceTo(b.max) : 30) * 0.05, 0.5, 8);

    const conv = v.accumOk();
    u.frame.value = conv ? (this.frame = (this.frame + 1) % 64) : 0;

    const du = this.dn.uniforms;
    du.tDepth.value = v.renderPass.rt.depthTexture;
    du.near.value = cam.near; du.far.value = cam.far;
    // One width, always. Narrowing it as the refinement converged was tried and dropped: a filter that
    // changes partway through a still makes the picture visibly shift, which is the same crawling complaint
    // in a new form. Bounced light is diffuse by nature, so a fixed 2.6 half-res texels costs nothing
    // visible - measured, it removes every bit of the dither the gather adds and leaves the brightness alone.
    du.blurPx.value = 2.6;

    // Twice a second even if nothing said so, as a backstop: a material edit or a placed object changes what
    // the buffer should hold, and there is no single place that reports every such change.
    const now = performance.now();
    if (this.albedoDirty || now - (this.albedoAt || 0) > 500) { this.drawAlbedo(r); this.albedoAt = now; }

    r.setRenderTarget(this.rt); this.qg.render(r);
    r.setRenderTarget(this.den); this.qd.render(r);      // clean the dither where the buffer is, at half size
    this.comp.uniforms.tDiffuse.value = read.texture;
    r.setRenderTarget(this.renderToScreen ? null : write); this.qc.render(r);
  }

  dispose() {
    this.rt.dispose(); this.den.dispose(); this.alb.dispose();
    this.gather.dispose(); this.dn.dispose(); this.comp.dispose();
    this.qg.dispose(); this.qd.dispose(); this.qc.dispose();
    for (const f of this.flat.values()) f.dispose();
    this.flat.clear();
  }
}
