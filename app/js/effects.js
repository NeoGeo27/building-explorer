// Weather particles (rain, snow) occluded by a roof height map, plus interior dust motes.
import * as THREE from 'three';
import { SHARED, setSnow, isRoad } from './materials.js';

const VERT = `
uniform vec3 uCam; uniform float uTime; uniform vec3 uBox; uniform vec3 uVel; uniform float uDrift; uniform float uSize; uniform float uStreak;
uniform sampler2D uRoof; uniform vec4 uRoofRect; uniform float uHasRoof;
uniform mat4 uOcc[8]; uniform float uOccN;
attribute float aSeed; attribute float aEnd;
varying float vA;
void main(){
  float sp = 0.75 + aSeed * 0.5;
  vec3 p = position + uVel * uTime * sp;
  p.x += sin(uTime * 0.8 + aSeed * 31.0) * uDrift;
  p.z += cos(uTime * 0.6 + aSeed * 17.0) * uDrift;
  p = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5 + uCam;
  p += normalize(uVel) * aEnd * uStreak;
  vA = smoothstep(uBox.x * 0.5, uBox.x * 0.25, length(p.xz - uCam.xz));
  if (uHasRoof > 0.5) {
    vec2 ruv = (p.xz - uRoofRect.xy) / uRoofRect.zw;
    if (ruv.x > 0.0 && ruv.x < 1.0 && ruv.y > 0.0 && ruv.y < 1.0) {
      float roof = texture2D(uRoof, ruv).r;
      if (p.y < roof) vA = 0.0;
    }
  }
  // Cars (they move, so they are not in the roof map): nothing falls inside one, whatever its windows are made of.
  for (int i = 0; i < 8; i++) {
    if (float(i) >= uOccN) break;
    vec3 q = (uOcc[i] * vec4(p, 1.0)).xyz;
    if (abs(q.x) < 1.0 && abs(q.y) < 1.0 && abs(q.z) < 1.0) vA = 0.0;
  }
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * (220.0 / max(0.5, -mv.z));
}`;

// Footprints in lying snow: a picture of how deep the snow is pressed, about 2.3 cm a pixel over 24 m around where
// the latest steps were (moved along as people walk on; prints left further away drop out). Falling snow slowly
// fills them in again. Read by the snow shader (materials.js) through SHARED.print.
const PRINT_N = 1024, PRINT_SPAN = 24; // (24 m: a car at speed carries the map along with it)
class SnowPrints {
  constructor(viewer) {
    this.v = viewer; this.on = false; this.cx = 0; this.cz = 0; this.t = 0;
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = PRINT_N;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false });
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.flipY = false; this.tex.generateMipmaps = false; this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    SHARED.print.value = this.tex;
    this.clear();
  }
  setOn(on) { if (on === this.on) return; this.on = on; if (!on) this.clear(); }
  clear() {
    this.ctx.globalCompositeOperation = 'source-over'; this.ctx.fillStyle = '#000'; this.ctx.fillRect(0, 0, PRINT_N, PRINT_N);
    this.tex.needsUpdate = true; SHARED.printRect.value.w = 0; this.used = false;
  }
  rect() { const x0 = this.cx - PRINT_SPAN / 2, z0 = this.cz - PRINT_SPAN / 2; SHARED.printRect.value.set(x0, z0, PRINT_SPAN, this.used ? 1 : 0); }
  // Keep the map centred near the walker: shift what is already there when they get within 5 m of its edge.
  follow(x, z) {
    if (!this.used) { this.cx = x; this.cz = z; return; }
    if (Math.abs(x - this.cx) < PRINT_SPAN / 2 - 5 && Math.abs(z - this.cz) < PRINT_SPAN / 2 - 5) return;
    const k = PRINT_N / PRINT_SPAN, dx = Math.round((x - this.cx) * k), dz = Math.round((z - this.cz) * k);
    const old = document.createElement('canvas'); old.width = old.height = PRINT_N; old.getContext('2d').drawImage(this.canvas, 0, 0);
    const c = this.ctx; c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000'; c.fillRect(0, 0, PRINT_N, PRINT_N);
    c.drawImage(old, -dx, -dz);
    this.cx += dx / k; this.cz += dz / k;
  }
  // One print: yaw is the walker's facing (forward = -sin, -cos); side 0 left, 1 right.
  add(x, z, yaw, side, gait) {
    if (!this.on) return;
    this.follow(x, z);
    const k = PRINT_N / PRINT_SPAN, c = this.ctx;
    c.save();
    c.translate((x - this.cx + PRINT_SPAN / 2) * k, (z - this.cz + PRINT_SPAN / 2) * k);
    c.rotate(-yaw + (side ? -0.08 : 0.08)); // toes turned out a little
    c.scale(k, k);
    c.globalCompositeOperation = 'lighten';
    const inner = side ? -1 : 1, run = gait === 'run';
    // A shoe sole about 28 cm by 10 cm, toe forward (-y), the inner side (towards the other foot) straighter.
    const sole = (g) => {
      const o = (x) => x * inner;
      c.beginPath();
      c.moveTo(o(0.0), 0.14 + g);
      c.bezierCurveTo(o(0.04 + g), 0.14 + g, o(0.042 + g), 0.08, o(0.036 + g), 0.03);
      c.bezierCurveTo(o(0.032 + g), -0.01, o(0.052 + g), -0.04, o(0.05 + g), -0.08);
      c.bezierCurveTo(o(0.048 + g), -0.13 - g, o(0.02), -0.145 - g, o(-0.004), -0.143 - g);
      c.bezierCurveTo(o(-0.03 - g), -0.14 - g, o(-0.046 - g), -0.11, o(-0.044 - g), -0.07);
      c.bezierCurveTo(o(-0.042 - g), -0.03, o(-0.028 - g), 0.0, o(-0.03 - g), 0.04);
      c.bezierCurveTo(o(-0.034 - g), 0.09, o(-0.036 - g), 0.14 + g, o(0.0), 0.14 + g);
      c.closePath(); c.fill();
    };
    // soft rim, then the pressed sole; running presses the toe deeper than the heel
    c.globalCompositeOperation = 'lighten';
    c.fillStyle = 'rgba(255,255,255,0.15)'; sole(0.022);
    c.fillStyle = 'rgba(255,255,255,0.35)'; sole(0.013);
    c.fillStyle = 'rgba(255,255,255,0.7)'; sole(0.005);
    const grad = c.createLinearGradient(0, -0.14, 0, 0.14);
    grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(1, run ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.95)');
    c.fillStyle = grad; sole(0);
    // tread bars across the sole, a little shallower than the rest
    c.globalCompositeOperation = 'darken'; c.fillStyle = 'rgba(205,205,205,1)';
    for (let i = 0; i < 6; i++) c.fillRect(-0.06, -0.125 + i * 0.022, 0.12, 0.008);
    for (let i = 0; i < 3; i++) c.fillRect(-0.06, 0.07 + i * 0.022, 0.12, 0.008);
    c.restore();
    this.used = true; this.rect(); this.tex.needsUpdate = true;
    this.v.requestRender(2);
  }
  // A wheel's track from a to b (world points), width in metres; wheel: which one, so each keeps its own tread
  // pattern running on.
  track(a, b, width, wheel = 0) {
    if (!this.on) return;
    this.follow(b.x, b.z);
    const k = PRINT_N / PRINT_SPAN, c = this.ctx, X = (p) => (p.x - this.cx + PRINT_SPAN / 2) * k, Z = (p) => (p.z - this.cz + PRINT_SPAN / 2) * k;
    this.treadAt ||= [0, 0, 0, 0];
    c.save();
    c.lineCap = 'round'; c.globalCompositeOperation = 'lighten';
    c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = (width + 0.05) * k; // pushed-up rim
    c.beginPath(); c.moveTo(X(a), Z(a)); c.lineTo(X(b), Z(b)); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = width * k;
    c.beginPath(); c.moveTo(X(a), Z(a)); c.lineTo(X(b), Z(b)); c.stroke();
    // tread blocks across the track, a little shallower than the rest
    c.globalCompositeOperation = 'darken'; c.lineCap = 'butt';
    c.strokeStyle = 'rgba(200,200,200,1)'; c.lineWidth = width * 0.8 * k;
    c.setLineDash([0.025 * k, 0.045 * k]); c.lineDashOffset = -this.treadAt[wheel] * k;
    c.beginPath(); c.moveTo(X(a), Z(a)); c.lineTo(X(b), Z(b)); c.stroke();
    c.restore();
    this.treadAt[wheel] = (this.treadAt[wheel] + Math.hypot(b.x - a.x, b.z - a.z)) % 0.07;
    this.used = true; this.rect(); this.tex.needsUpdate = true;
  }
  // Falling snow fills the prints in: about half gone after two minutes.
  update(dt, falling) {
    if (!this.used || !falling) return;
    this.t += dt;
    if (this.t < 3) return;
    this.t = 0;
    const c = this.ctx; c.globalCompositeOperation = 'source-over'; c.fillStyle = 'rgba(0,0,0,0.018)'; c.fillRect(0, 0, PRINT_N, PRINT_N);
    this.tex.needsUpdate = true; this.v.requestRender(2);
  }
}

// A lightning bolt: a jagged stroke from the cloud base to the ground with a few forks, as a flat ribbon turned to
// face the camera, drawn bright enough for the bloom to make it glow.
function boltGeometry(top, bottom, toCam, scale = 1) {
  const pts = [top, bottom];
  const jag = (a, b, depth, spread, out) => {
    if (depth === 0) { out.push(b); return; }
    const m = a.clone().lerp(b, 0.42 + Math.random() * 0.16), L = a.distanceTo(b);
    m.x += (Math.random() - 0.5) * L * spread; m.z += (Math.random() - 0.5) * L * spread;
    jag(a, m, depth - 1, spread, out); jag(m, b, depth - 1, spread, out);
  };
  const strokes = [];
  const main = [top.clone()]; jag(top, bottom, 5, 0.55, main); strokes.push({ p: main, w: 1.3 * scale });
  for (let k = 0, n = 1 + Math.floor(Math.random() * 3); k < n; k++) {
    const from = main[4 + Math.floor(Math.random() * (main.length * 0.5))], L = top.distanceTo(bottom) * (0.15 + Math.random() * 0.25);
    const to = from.clone().add(new THREE.Vector3((Math.random() - 0.5) * L, -L * (0.6 + Math.random() * 0.4), (Math.random() - 0.5) * L));
    const br = [from.clone()]; jag(from, to, 4, 0.6, br); strokes.push({ p: br, w: 0.55 * scale });
  }
  const pos = [], side = new THREE.Vector3(), d = new THREE.Vector3();
  for (const { p, w } of strokes) for (let i = 0; i < p.length - 1; i++) {
    const a = p[i], b = p[i + 1], wa = w * (1 - (i / p.length) * 0.5), wb = w * (1 - ((i + 1) / p.length) * 0.5);
    d.subVectors(b, a); side.crossVectors(d, toCam).normalize();
    const a1 = a.clone().addScaledVector(side, wa), a2 = a.clone().addScaledVector(side, -wa), b1 = b.clone().addScaledVector(side, wb), b2 = b.clone().addScaledVector(side, -wb);
    pos.push(...a1.toArray(), ...a2.toArray(), ...b1.toArray(), ...b1.toArray(), ...a2.toArray(), ...b2.toArray());
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

export class Weather {
  constructor(viewer) {
    this.v = viewer;
    this.group = new THREE.Group(); this.group.name = '__weather';
    viewer.scene.add(this.group);
    this.uniforms = {
      uCam: { value: new THREE.Vector3() }, uTime: { value: 0 }, uBox: { value: new THREE.Vector3(60, 30, 60) }, uVel: { value: new THREE.Vector3(0, -1, 0) },
      uDrift: { value: 0 }, uSize: { value: 1 }, uStreak: { value: 0 }, uRoof: { value: null }, uRoofRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uHasRoof: { value: 0 },
      uColor: { value: new THREE.Color(1, 1, 1) }, uAlpha: { value: 1 },
      uOcc: { value: Array.from({ length: 8 }, () => new THREE.Matrix4()) }, uOccN: { value: 0 },
    };
    this.mode = 'none'; this.dust = false; this.t = 0; this.occBox = new WeakMap();
    this.prints = viewer.snowPrints = new SnowPrints(viewer);
    viewer.addEventListener('beforeRender', (e) => this.update(e.detail.dt));
    viewer.addEventListener('model', () => { this.roofDirty = true; if (this.mode !== 'none') this.buildRoof(); SHARED.snowOn = false; this.prints.clear(); this.applySnow(); });
  }

  set(mode, dust) {
    this.mode = mode; this.dust = dust;
    SHARED.rain.value = mode === 'rain' ? 1 : 0; // puddles show rings while it rains
    this.applySnow();
    this.bolt = null;
    for (const c of [...this.group.children]) { this.group.remove(c); c.geometry.dispose(); c.material.dispose(); }
    if (mode !== 'none') { if (this.roofDirty !== false) this.buildRoof(); this.group.add(mode === 'rain' ? this.makeRain() : this.makeSnow()); }
    if (dust) this.group.add(this.makeDust());
    this.v.setAnimating('weather', mode !== 'none' || dust);
  }

  // Lying snow (materials.js) while it snows, by the amount under Effects.
  applySnow(scan = false) {
    SHARED.snowSheen.value = this.v.S.scene.snowSheen ?? 0.35;
    SHARED.snowRoadAmt.value = this.v.S.scene.snowRoad ?? 0.15;
    this.prints.setOn(this.mode === 'snow' && (this.v.S.scene.snow ?? 0.6) > 0.001);
    setSnow(this.v.model, this.mode === 'snow' ? (this.v.S.scene.snow ?? 0.6) : 0, this.v.S.scene.snowSeed || 0, scan);
    this.v.requestRender(2);
  }

  buildRoof() {
    const b = this.v.bounds; if (!b) return;
    const n = 256, pad = 2;
    const x0 = b.min.x - pad, z0 = b.min.z - pad, w = b.max.x - b.min.x + pad * 2, d = b.max.z - b.min.z + pad * 2;
    const data = new Float32Array(n * n * 4);
    const o = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0), road = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      o.set(x0 + (i + 0.5) / n * w, b.max.y + 5, z0 + (j + 0.5) / n * d);
      const h = this.v.rayHit(o, down, b.max.y + 10);
      const y = h && !h.object.userData.isGround && h.object !== this.v.groundMesh ? h.point.y : -1e4;
      data[(j * n + i) * 4] = y;
      const hm = h && (Array.isArray(h.object.material) ? h.object.material[h.face?.materialIndex ?? 0] : h.object.material);
      road[j * n + i] = hm && isRoad(hm) ? 1 : 0;
    }
    this.buildRoad(road, n, w / n);
    const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
    tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
    this.uniforms.uRoof.value?.dispose?.();
    this.uniforms.uRoof.value = tex;
    this.uniforms.uRoofRect.value.set(x0, z0, w, d);
    this.uniforms.uHasRoof.value = 1;
    SHARED.snowRoof.value = tex; SHARED.snowRect.value.set(x0, z0, w, d); // lying snow stays out from under roofs too
    this.roofDirty = false;
  }

  // How deep inside a road each spot is: the road map blurred over about 2.5 m (three box blurs), 1 in the middle of
  // a road, about 0.5 at its edge. Smooth (filtered) so the cleared middle has no steps.
  buildRoad(src, n, cell) {
    const r = Math.max(1, Math.round(2.5 / cell / 1.7));
    const a = Float32Array.from(src), b = new Float32Array(n * n);
    const pass = (from, to, dx, dy) => {
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        let s = 0, c = 0;
        for (let k = -r; k <= r; k++) { const x = i + k * dx, y = j + k * dy; if (x < 0 || y < 0 || x >= n || y >= n) continue; s += from[y * n + x]; c++; }
        to[j * n + i] = s / c;
      }
    };
    for (let it = 0; it < 3; it++) { pass(a, b, 1, 0); pass(b, a, 0, 1); }
    const px = new Uint8Array(n * n * 4);
    for (let k = 0; k < n * n; k++) px[k * 4] = Math.round(Math.min(1, a[k]) * 255);
    const tex = new THREE.DataTexture(px, n, n, THREE.RGBAFormat);
    tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
    SHARED.snowRoad.value?.dispose?.();
    SHARED.snowRoad.value = tex;
  }

  base(count, verts) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(count * verts * 3), seed = new Float32Array(count * verts), end = new Float32Array(count * verts);
    const B = this.uniforms.uBox.value;
    for (let i = 0; i < count; i++) {
      const x = Math.random() * B.x, y = Math.random() * B.y, z = Math.random() * B.z, s = Math.random();
      for (let k = 0; k < verts; k++) { const j = i * verts + k; pos[j * 3] = x; pos[j * 3 + 1] = y; pos[j * 3 + 2] = z; seed[j] = s; end[j] = k; }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    return g;
  }

  material(frag, extra = {}) {
    return new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: frag, transparent: true, depthWrite: false, ...extra });
  }

  makeRain() {
    const u = this.uniforms;
    u.uBox.value.set(50, 26, 50); u.uVel.value.set(2.3, -9, 1.0); u.uDrift.value = 0; u.uStreak.value = 0.45; u.uSize.value = 1; // falling at about 15° in the wind
    const m = new THREE.LineSegments(this.base(9000, 2), this.material(`uniform vec3 uColor; uniform float uAlpha; varying float vA; void main(){ gl_FragColor = vec4(uColor, 0.28 * vA * uAlpha); }`));
    m.frustumCulled = false; m.name = 'Rain';
    return m;
  }

  makeSnow() {
    const u = this.uniforms;
    u.uBox.value.set(50, 26, 50); u.uVel.value.set(0.2, -0.9, 0.1); u.uDrift.value = 0.6; u.uStreak.value = 0; u.uSize.value = 0.22;
    const m = new THREE.Points(this.base(12000, 1), this.material(`uniform vec3 uColor; uniform float uAlpha; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.15, d); gl_FragColor = vec4(uColor, a * 0.85 * vA * uAlpha); }`));
    m.frustumCulled = false; m.name = 'Snow';
    return m;
  }

  makeDust() {
    const n = 900, g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = Math.random() * 12; pos[i * 3 + 1] = Math.random() * 4; pos[i * 3 + 2] = Math.random() * 12; seed[i] = Math.random(); }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.dustU = { uCam: this.uniforms.uCam, uTime: this.uniforms.uTime, uBright: { value: 1 } };
    const m = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.dustU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform vec3 uCam; uniform float uTime; attribute float aSeed; varying float vA;
        void main(){ vec3 B = vec3(12.0, 4.0, 12.0); vec3 p = position + vec3(sin(uTime*0.13+aSeed*40.0), sin(uTime*0.09+aSeed*13.0)*0.6, cos(uTime*0.11+aSeed*27.0)) * 0.6;
          p = mod(p - uCam + B*0.5, B) - B*0.5 + uCam; vA = (0.5 + 0.5 * sin(uTime * 1.3 + aSeed * 60.0)) * smoothstep(6.0, 2.0, length(p - uCam));
          vec4 mv = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = (2.0 + aSeed * 3.0) * (6.0 / max(0.3, -mv.z)); }`,
      fragmentShader: `uniform float uBright; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * vA; gl_FragColor = vec4(vec3(1.0, 0.92, 0.78) * uBright, a * 0.55); }`,
    }));
    m.frustumCulled = false; m.name = 'Dust';
    return m;
  }

  // The boxes of the nearest cars (from occluders(), set by the app), turned so a falling flake can be tested
  // against each in the car's own frame. A car's box is measured once, in its own frame.
  updateOccluders() {
    const u = this.uniforms, nodes = this.occluders?.() || [], cam = this.v.camera.position;
    const list = nodes.filter((n) => n.parent).map((n) => ({ n, d: n.getWorldPosition(new THREE.Vector3()).distanceToSquared(cam) })).sort((a, b) => a.d - b.d).slice(0, 8);
    let k = 0;
    for (const { n } of list) {
      let b = this.occBox.get(n);
      if (!b) {
        n.updateWorldMatrix(true, true);
        const inv = n.matrixWorld.clone().invert(), m = new THREE.Matrix4(), bb = new THREE.Box3(); b = new THREE.Box3();
        n.traverse((o) => { if (!o.isMesh || !o.geometry || o.name.startsWith('__')) return; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.union(bb.copy(o.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld))); });
        if (b.isEmpty()) continue;
        b.expandByScalar(0.03);
        this.occBox.set(n, b);
      }
      const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      u.uOcc.value[k++].multiplyMatrices(n.matrixWorld, new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).scale(s)).invert();
    }
    u.uOccN.value = k;
  }

  // Drops on the lens while it rains, out in the open: fade in over a few seconds, and away again under a roof
  // or when the rain stops (looked up twice a second).
  updateLens(dt) {
    const lu = this.v.lens?.uniforms.rainLens; if (!lu) return;
    this.lensT = (this.lensT || 0) - dt;
    if (this.lensT <= 0) { this.lensT = 0.5; this.camInside = !!this.v.isInterior?.(this.v.camera.position); this.lensIn = this.mode === 'rain' && !this.camInside; }
    const want = this.lensIn ? (this.v.S.scene.lensRain ?? 0.3) : 0;
    lu.value += (want - lu.value) * Math.min(1, dt * (want > lu.value ? 0.35 : 0.8));
    if (Math.abs(want - lu.value) < 0.002) lu.value = want;
  }

  // Thunder and lightning (S.scene.storm 0-1, with rain): strikes at random, on average every 45 s at the low end
  // down to every 6 s at the top. Each lights the whole picture in a few quick pulses (less from inside), often
  // shows a bolt somewhere off in the distance, and its thunder follows at the speed of sound.
  updateStorm(dt) {
    const lu = this.v.lens?.uniforms.flash, s = this.mode === 'rain' ? (this.v.S.scene.storm || 0) : 0;
    if (!lu) return;
    if (s <= 0) { if (lu.value) lu.value = 0; this.endBolt(); this.nextStrike = null; return; }
    const now = performance.now() / 1000;
    if (this.nextStrike == null) this.nextStrike = now + 2 + Math.random() * 4; // the first soon after it is turned up
    if (now >= this.nextStrike) { this.strike(s); this.nextStrike = now + -Math.log(1 - Math.random() * 0.95) * THREE.MathUtils.lerp(45, 6, s); }
    let f = 0;
    if (this.flashAt != null) {
      const t = now - this.flashAt;
      for (const [at, k] of this.pulses) if (t >= at) f += k * Math.exp(-(t - at) / 0.07);
      f *= this.flashK * (this.camInside ? 0.35 : 1);
      if (t > 1.2) { this.flashAt = null; f = 0; }
      // The bolt stays for the whole flicker (about 0.6 s), flaring with each pulse, then is gone.
      if (this.bolt) { let b = 0; for (const [at] of this.pulses) if (t >= at) b = Math.max(b, Math.exp(-(t - at) / 0.16)); this.bolt.material.uniforms.opacity.value = Math.min(1, 0.25 + b); if (t > 0.65) this.endBolt(); }
    }
    lu.value = Math.min(1.2, f);
  }
  strike(s) {
    // Mostly somewhere in front of you (so it is seen), now and then off to the side or behind (only its flash).
    const cam = this.v.camera.position, fw = new THREE.Vector3(); this.v.camera.getWorldDirection(fw);
    const a = Math.atan2(fw.x, fw.z) + (Math.random() < 0.85 ? (Math.random() - 0.5) * 1.6 : Math.PI * (0.5 + Math.random()));
    const dist = 300 + Math.random() * 700;
    this.flashAt = performance.now() / 1000;
    this.pulses = [[0, 1]]; for (let i = 0, n = 1 + Math.floor(Math.random() * 3); i < n; i++) this.pulses.push([0.05 + Math.random() * 0.35, 0.3 + Math.random() * 0.6]);
    this.flashK = (0.6 + 0.5 * Math.random()) * (0.6 + 0.4 * s) * (1.3 - dist / 1500);
    this.endBolt();
    if (Math.random() < 0.9) { // a bolt (otherwise a flash within the clouds)
      const gy = this.v.bounds?.min.y ?? 0, x = cam.x + Math.sin(a) * dist, z = cam.z + Math.cos(a) * dist;
      const top = new THREE.Vector3(x + (Math.random() - 0.5) * 120, gy + 260 + Math.random() * 120, z + (Math.random() - 0.5) * 120);
      const geo = boltGeometry(top, new THREE.Vector3(x, gy, z), cam.clone().sub(top).normalize(), dist / 350); // wider further off, so it stays a few pixels across
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        uniforms: { opacity: { value: 1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float opacity; void main(){ gl_FragColor = vec4(vec3(7.0, 7.4, 9.0), opacity); }', // far brighter than the sky, so it shows by day and the bloom makes it glow
      }));
      m.name = 'Lightning'; m.frustumCulled = false; m.renderOrder = 5; m.userData.noAO = true; m.userData.noMirror = true; // light, not a surface
      this.bolt = m; this.group.add(m);
    }
    this.sound?.()?.thunder?.(dist, 0.6 + 0.4 * Math.random());
  }
  endBolt() { if (!this.bolt) return; this.group.remove(this.bolt); this.bolt.geometry.dispose(); this.bolt.material.dispose(); this.bolt = null; }

  update(dt) {
    this.updateLens(dt);
    this.updateStorm(dt);
    this.prints.update(dt, this.mode === 'snow');
    if (this.mode === 'none' && !this.dust) return;
    if (this.mode !== 'none') this.updateOccluders();
    this.t += dt;
    const u = this.uniforms;
    u.uTime.value = this.t;
    u.uCam.value.copy(this.v.camera.position);
    const light = Math.min(1.2, 0.08 + this.v.sun.intensity * 0.2 + this.v.S.env.intensity * 0.25);
    u.uColor.value.setRGB(0.72 * light, 0.76 * light, 0.82 * light);
    if (this.mode === 'snow') u.uColor.value.setRGB(1.1 * light, 1.1 * light, 1.15 * light);
    if (this.dustU) this.dustU.uBright.value = 0.4 + this.v.sun.intensity * 0.25;
  }
}
