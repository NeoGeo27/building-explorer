// Short low-poly grass on lawns, only around the camera when it is close to the ground.
// Lawn surfaces are found by material or object name (grass, lawn, turf). The lawn is split into square cells; a
// cell is scattered with tufts the first time the camera comes near (spread over frames), and kept. Each frame the
// cells within reach are copied into instanced meshes. In the shader, tufts shrink into the ground towards the
// edge of the reach and as the camera rises, sway a little in the wind, and lie flat under feet and wheels.
//
// Three things grow in the same scatter: grass tufts, dry weeds (coarse straw-coloured stalks gone to seed) and
// flowering weeds (daisies and dandelions on thin stems). Each scattered point carries a number of its own, and
// which of the three it becomes is decided from that number against the two sliders when the frame is built, so
// moving a slider changes the mix at once without scattering the lawn again. Height does the same; only the
// density slider has to lay the points out afresh.
import * as THREE from 'three';

const CELL = 4;           // metres
const DENSITY = 30;       // tufts per square metre (halved on the Fast quality setting)
const BASE_H = 0.065;     // the height a tuft is modelled at, which the height slider is a multiple of
const MOST_WEEDS = 0.34;  // the share of the scatter the sliders can turn into weeds and into flowers
const MOST_FLOWERS = 0.11;
const REACH = 18;         // metres around the camera
const SHOW_BELOW = 14;    // camera height above the lawn where grass starts to appear, fully in by FULL_BELOW
const FULL_BELOW = 8;
const MAX = 34000;        // tufts drawn at once (weeds and flowers have smaller budgets of their own)
const LAWN = /\b(grass|lawn|turf)\b|grass|lawn/i;
const NOT_LAWN = /tall|ornamental|hedge|tree|shrub|plant|bush|leaf|leaves|canopy/i;

const _v = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3(0, -1, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color(), UP = new THREE.Vector3(0, 1, 0);

// One tuft: seven thin blades (a triangle each) in a small clump, leaning outwards. uv.y runs root (0) to tip (1).
function tuftGeometry() {
  const pos = [], uv = [], col = [], rnd = mulberry(7);
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2, r = 0.012 + rnd() * 0.05, x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 0.045 + rnd() * 0.04, w = 0.008 + rnd() * 0.005, face = rnd() * Math.PI;
    const ox = Math.cos(face) * w, oz = Math.sin(face) * w;
    const lean = 0.25 + rnd() * 0.35, tx = x + Math.cos(a) * h * lean, tz = z + Math.sin(a) * h * lean;
    pos.push(x - ox, 0, z - oz, x + ox, 0, z + oz, tx, h, tz);
    uv.push(0, 0, 1, 0, 0.5, 1);
    const tip = 1.3 + rnd() * 0.25;
    col.push(0.68, 0.68, 0.62, 0.68, 0.68, 0.62, tip, tip * 1.04, tip * 0.92); // darker roots, sunlit yellow-green tips
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill([0, 1, 0]).flat(), 3)); // lit like the lawn
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
// A blade or stalk: a tapered strip curving from the ground towards (dx, dz), as `segs` quads. uv.y runs root
// (0) to tip (1), which is what the shader uses to sway the top and leave the root planted.
function blade(P, x, z, h, w, dx, dz, bend, segs, root, tip, ax, az) {
  let px = x, py = 0, pz = z, pw = w, pt = 0;
  const ox = ax === undefined ? -dz : ax, oz = az === undefined ? dx : az;   // across the way it leans
  for (let i = 1; i <= segs; i++) {
    const t = i / segs, k = t * t;                           // most of the lean near the top
    const nx = x + dx * bend * k * h, ny = h * t, nz = z + dz * bend * k * h;
    const nw = w * (1 - t * 0.92);
    const c0 = [0, 1, 2].map((j) => root[j] + (tip[j] - root[j]) * pt);
    const c1 = [0, 1, 2].map((j) => root[j] + (tip[j] - root[j]) * t);
    P.pos.push(px - ox * pw, py, pz - oz * pw, px + ox * pw, py, pz + oz * pw, nx - ox * nw, ny, nz - oz * nw);
    P.uv.push(0, pt, 1, pt, 0, t);
    P.col.push(...c0, ...c0, ...c1);
    P.pos.push(px + ox * pw, py, pz + oz * pw, nx + ox * nw, ny, nz + oz * nw, nx - ox * nw, ny, nz - oz * nw);
    P.uv.push(1, pt, 1, t, 0, t);
    P.col.push(...c0, ...c1, ...c1);
    px = nx; py = ny; pz = nz; pw = nw; pt = t;
  }
}
// A flower head: a small disc of petals round a middle of its own, lying nearly flat on top of its stem.
function head(P, x, y, z, r, petal, middle) {
  for (let i = 0; i < 7; i++) {
    const a0 = (i / 7) * Math.PI * 2, a1 = ((i + 1) / 7) * Math.PI * 2;
    P.pos.push(x, y, z, x + Math.cos(a0) * r, y + 0.0015, z + Math.sin(a0) * r, x + Math.cos(a1) * r, y + 0.0015, z + Math.sin(a1) * r);
    P.uv.push(1, 1, 1, 1, 1, 1);
    P.col.push(...middle, ...petal, ...petal);
  }
}
function buildGeo(P) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(P.pos.length / 3).fill([0, 1, 0]).flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(P.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(P.col, 3));
  return g;
}

// A dry weed: three coarse stalks standing above the grass, two of them carrying a narrow seed spike, the way
// a plantain or a dead dandelion does. Drawn against a straw-coloured material, so these colours only shade it.
function weedGeometry() {
  const P = { pos: [], uv: [], col: [] }, rnd = mulberry(23);
  const root = [0.55, 0.6, 0.46], tip = [0.95, 0.92, 0.78];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rnd() * 1.2, r = 0.006 + rnd() * 0.022;
    const dx = Math.cos(a), dz = Math.sin(a), x = dx * r, z = dz * r;
    const h = 0.085 + rnd() * 0.055, w = 0.0022 + rnd() * 0.0012, bend = 0.16 + rnd() * 0.22;
    blade(P, x, z, h, w, dx, dz, bend, 2, root, tip);
    if (i < 2) { // the seed spike: a narrow taper carrying on from the top of the stalk
      const sh = h * 0.3, sw = 0.0045 + rnd() * 0.0015;
      const sx = x + dx * bend * h, sz = z + dz * bend * h;
      const Q = { pos: [], uv: [], col: [] };
      // two faces crossed through the stalk, so the spike has some body from whichever way you look at it
      blade(Q, sx, sz, sh, sw, dx, dz, 0.35, 2, [0.9, 0.84, 0.66], [1.0, 0.92, 0.7]);
      blade(Q, sx, sz, sh, sw * 0.85, dx, dz, 0.35, 2, [0.86, 0.8, 0.62], [0.96, 0.88, 0.66], dx, dz);
      for (let k = 1; k < Q.pos.length; k += 3) Q.pos[k] += h;
      for (let k = 1; k < Q.uv.length; k += 2) Q.uv[k] = 1;   // the spike rides with the tip of the stalk
      P.pos.push(...Q.pos); P.uv.push(...Q.uv); P.col.push(...Q.col);
    }
  }
  return buildGeo(P);
}

// A flowering weed: thin stems out of the grass with a daisy or a dandelion on each, and two low leaves. Drawn
// against a white material, so these colours are the ones you see.
function flowerGeometry() {
  const P = { pos: [], uv: [], col: [] }, rnd = mulberry(91);
  const leaf = [0.30, 0.42, 0.17], stem = [0.34, 0.47, 0.20], stemTip = [0.46, 0.58, 0.26];
  const white = [1.0, 1.0, 0.96], yellowMid = [1.0, 0.82, 0.22], yellow = [1.0, 0.80, 0.16];
  for (let i = 0; i < 2; i++) { // low leaves, which is most of what you see of a daisy in a lawn
    const a = rnd() * Math.PI * 2;
    blade(P, 0, 0, 0.035 + rnd() * 0.02, 0.009, Math.cos(a), Math.sin(a), 1.5, 2, leaf, leaf);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rnd() * 0.8, r = 0.006 + rnd() * 0.016;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 0.075 + rnd() * 0.055, bend = 0.18 + rnd() * 0.22;
    blade(P, x, z, h, 0.0028, Math.cos(a), Math.sin(a), bend, 2, stem, stemTip);
    const hx = x + Math.cos(a) * bend * h, hz = z + Math.sin(a) * bend * h;
    if (i === 2) head(P, hx, h, hz, 0.013 + rnd() * 0.004, yellow, [1.0, 0.72, 0.1]);
    else head(P, hx, h, hz, 0.011 + rnd() * 0.004, white, yellowMid);
  }
  return buildGeo(P);
}

function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hash2 = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };

// Average colour of the lawn: its colour times the mean of its texture (read small), so the tufts blend in.
function lawnColour(mat) {
  const c = mat.color ? mat.color.clone() : new THREE.Color(0.3, 0.45, 0.2);
  const img = mat.map?.image;
  if (img && (img.width || img.videoWidth)) {
    try {
      const cv = document.createElement('canvas'); cv.width = cv.height = 16;
      const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 16, 16);
      const d = x.getImageData(0, 0, 16, 16).data; let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4, t = new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
      c.multiply(t);
    } catch (e) { /* texture not readable: plain colour */ }
  }
  return c;
}

export class Grass {
  constructor(viewer) {
    this.v = viewer;
    this.lawns = []; this.lawnSet = new Set(); this.cells = new Map(); this.queue = [];
    this.pushers = [];
    this.uniforms = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uReach: { value: REACH }, uVis: { value: 0 }, uPush: { value: [new THREE.Vector4(0, -1e4, 0, 0), new THREE.Vector4(0, -1e4, 0, 0)] } };
    this.mat = this.makeMat('__grass');
    this.setup(viewer);
  }
  // Grass, weeds and flowers all sway, fade out and lie down together, so they share one shader.
  makeMat(name, colour) {
    const mat = new THREE.MeshStandardMaterial({ name, vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    if (colour) mat.color.copy(colour);
    mat.userData.noEdit = true;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
uniform float uTime, uReach, uVis; uniform vec3 uCam; uniform vec4 uPush[2];`).replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 org = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float d = distance(org.xz, uCam.xz);
  float k = (1.0 - smoothstep(uReach * 0.55, uReach, d)) * uVis;
  float tip = uv.y * uv.y;
  // Wind: a slow travelling sway, more at the tips.
  float w = sin(uTime * 1.7 + org.x * 0.55 + org.z * 0.35) + 0.4 * sin(uTime * 3.1 + org.x * 1.7 - org.z * 1.1);
  transformed.x += w * 0.012 * tip; transformed.z += w * 0.006 * tip;
  // Flattened under feet and wheels.
  for (int i = 0; i < 2; i++) {
    vec2 dv = org.xz - uPush[i].xz; float r = uPush[i].w;
    if (r > 0.0 && abs(org.y - uPush[i].y) < 1.0) { float f = smoothstep(r * 0.35, r, length(dv)); k *= mix(0.3, 1.0, f); }
  }
  transformed *= k;
}`);
      // Both sides of a blade lit like the lawn (no flipped, dark back faces).
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize( vNormal );');
    };
    mat.customProgramCacheKey = () => '3dbld-grass';
    return mat;
  }
  // One of the three kinds. Weeds and flowers are only built the first time a slider asks for them, so a lawn
  // nobody has weeded costs nothing.
  part(i) {
    const P = this.parts[i];
    if (P.mesh) return P;
    P.geo = P.make();
    P.mat = i === 0 ? this.mat : this.makeMat('__grass_' + P.id, P.colour);
    P.mat.clippingPlanes = this.mat.clippingPlanes;
    const mesh = new THREE.InstancedMesh(P.geo, P.mat, P.max);
    mesh.name = '__grass_' + P.id; mesh.count = 0; mesh.visible = false; mesh.frustumCulled = false;
    mesh.castShadow = false; mesh.receiveShadow = true; mesh.userData.noAO = true; mesh.userData.noCollide = true;
    mesh.raycast = () => {};
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(P.max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.v.helpers.add(mesh);
    P.mesh = mesh; P.M = mesh.instanceMatrix.array; P.C = mesh.instanceColor.array;
    return P;
  }
  setup(viewer) {
    this.parts = [
      { id: 'tuft', make: tuftGeometry, max: MAX, wide: 1, hk: 1, bright: 1 },
      { id: 'weed', make: weedGeometry, max: 11000, wide: 0.9, hk: 0.45, bright: 1, colour: new THREE.Color(0.52, 0.43, 0.21) },
      { id: 'flower', make: flowerGeometry, max: 8000, wide: 1, hk: 0.3, bright: 1, colour: new THREE.Color(1, 1, 1) },
    ];
    this.part(0);
    this.mesh = this.parts[0].mesh;
    this.last = new THREE.Vector3(1e9, 0, 0); this.lastVis = -1; this.t = 0;
    this.rc = new THREE.Raycaster(); this.rc.firstHitOnly = true;
    viewer.addEventListener('model', () => this.onModel());
    // A section cut removes the grass along with the ground it stands on.
    viewer.addEventListener('section', () => {
      const planes = viewer.S.section.on ? (viewer.sectionPlanes || [viewer.sectionPlane]) : null;
      for (const P of this.parts) {
        if (P.mat && P.mat.clippingPlanes !== planes) { P.mat.clippingPlanes = planes; P.mat.needsUpdate = true; }
      }
    });
    viewer.addEventListener('beforeRender', (e) => this.update(e.detail.dt));
  }
  setEnabled(on) { this.v.S.fx.grass = on; if (!on) this.hide(); this.last.set(1e9, 0, 0); this.v.requestRender(); }
  hide() { for (const P of this.parts) if (P.mesh) P.mesh.visible = false; }
  // Lay the lawn out again: only the density slider needs this, since height and the weed mix are worked out
  // afresh every frame from what was already scattered.
  rescatter() { this.cells.clear(); this.last.set(1e9, 0, 0); this.v.requestRender(); }
  // Who flattens the grass: [{ x, y, z, r }], at most two.
  setPushers(list) { this.pushers = list; }

  onModel() {
    this.lawns = []; this.lawnSet.clear(); this.cells.clear(); this.queue = [];
    for (const P of this.parts) if (P.mesh) { P.mesh.count = 0; P.mesh.visible = false; }
    const m = this.v.model; if (!m) return;
    let colMat = null, area = 0;
    m.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh || o.userData.plant) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const hit = mats.some((mt) => mt && LAWN.test(`${mt.name} ${o.name}`) && !NOT_LAWN.test(`${mt.name} ${o.name}`));
      if (!hit) return;
      this.lawns.push(o); this.lawnSet.add(o);
      o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld), a = (b.max.x - b.min.x) * (b.max.z - b.min.z);
      if (a > area) { area = a; colMat = mats.find((mt) => LAWN.test(`${mt.name} ${o.name}`)) || mats[0]; }
    });
    if (!this.lawns.length) return;
    this.box = new THREE.Box3(); for (const o of this.lawns) this.box.expandByObject(o);
    // Everything else that could sit on the lawn (paths, planters, hedges, cars), with its world box, so each cell
    // only tests the few that overlap it.
    this.obst = [];
    const lo = this.box.min.y - 0.3, hi = this.box.max.y + 1.3;
    m.traverse((o) => {
      if (!o.isMesh || this.lawnSet.has(o) || o.isSkinnedMesh || !o.geometry) return;
      const b = new THREE.Box3().setFromObject(o);
      if (b.max.y < lo || b.min.y > hi || b.max.x < this.box.min.x || b.min.x > this.box.max.x || b.max.z < this.box.min.z || b.min.z > this.box.max.z) return;
      this.obst.push({ o, b });
    });
    this.mat.color.copy(lawnColour(colMat)).multiplyScalar(1.05);
    this.mat.needsUpdate = true;
    this.last.set(1e9, 0, 0);
  }

  // Scatters one cell: a point is kept where the lawn faces up and nothing else (path, planter, hedge, car) lies on it.
  genCell(cx, cz) {
    const key = cx + ',' + cz;
    const dens = (this.v.S.cam.quality === 'performance' ? 0.5 : 1) * (this.v.S.fx.grassDensity ?? DENSITY);
    const n = Math.round(CELL * CELL * dens), out = [], rnd = mulberry((cx * 73856093) ^ (cz * 19349663));
    const top = this.box.max.y + 1, rc = this.rc;
    const x0 = cx * CELL, z0 = cz * CELL;
    const near = this.obst.filter(({ b }) => b.max.x >= x0 && b.min.x <= x0 + CELL && b.max.z >= z0 && b.min.z <= z0 + CELL);
    for (let i = 0; i < n; i++) {
      const x = (cx + rnd()) * CELL, z = (cz + rnd()) * CELL;
      rc.set(_o.set(x, top, z), _d); rc.far = top - this.box.min.y + 2;
      const h = rc.intersectObjects(this.lawns, false)[0];
      if (!h || !h.face) continue;
      const nrm = _v.copy(h.face.normal).transformDirection(h.object.matrixWorld);
      if (Math.abs(nrm.y) < 0.75) continue;
      let blocked = false;
      for (const { o, b } of near) {
        if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z || b.max.y < h.point.y - 0.03 || b.min.y > h.point.y + 1.2 || !this.v.visibleChain(o)) continue;
        rc.set(_o.set(x, h.point.y + 1.2, z), _d); rc.far = 1.25;
        const hit = rc.intersectObject(o, false)[0];
        if (hit && hit.point.y > h.point.y - 0.03) { blocked = true; break; }
      }
      if (blocked) continue;
      // the last number decides later whether this becomes grass, a weed or a flower
      out.push(x, h.point.y, z, rnd() * Math.PI * 2, 0.8 + rnd() * 0.4, 0.85 + rnd() * 0.3 + (hash2(x * 0.3, z * 0.3) - 0.5) * 0.2, rnd());
    }
    this.cells.set(key, new Float32Array(out));
  }

  update(dt) {
    this.t += dt; this.uniforms.uTime.value = this.t;
    if (this.v.S.fx.grass === false || !this.lawns.length) { this.hide(); return; }
    const cam = this.v.camera.position;
    this.uniforms.uCam.value.copy(cam);
    // How close to the ground: height over the lawn below (or its top, beyond it).
    const inside = cam.x > this.box.min.x - REACH && cam.x < this.box.max.x + REACH && cam.z > this.box.min.z - REACH && cam.z < this.box.max.z + REACH;
    const moved = cam.distanceToSquared(this.last) > 0.6 * 0.6;
    if (moved) {
      this.rc.set(_o.copy(cam), _d); this.rc.far = 200;
      const g = inside ? this.rc.intersectObjects(this.lawns, false)[0] : null;
      this.h = g ? cam.y - g.point.y : cam.y - this.box.max.y;
    }
    const vis = inside ? THREE.MathUtils.smoothstep(SHOW_BELOW - this.h, 0, SHOW_BELOW - FULL_BELOW) : 0;
    this.uniforms.uVis.value = vis;
    const P = this.uniforms.uPush.value;
    for (let i = 0; i < 2; i++) { const p = this.pushers[i]; if (p) P[i].set(p.x, p.y, p.z, p.r); else P[i].set(0, -1e4, 0, 0); }
    if (vis <= 0) { this.hide(); this.last.set(1e9, 0, 0); return; }
    // Scatter a few new cells per frame (nearest first), then refill when the camera has moved or cells arrived.
    let made = 0;
    const reach = this.v.S.cam.quality === 'performance' ? REACH * 0.7 : REACH;
    this.uniforms.uReach.value = reach;
    const c0x = Math.floor((cam.x - reach) / CELL), c1x = Math.floor((cam.x + reach) / CELL);
    const c0z = Math.floor((cam.z - reach) / CELL), c1z = Math.floor((cam.z + reach) / CELL);
    const want = [];
    for (let cx = c0x; cx <= c1x; cx++) for (let cz = c0z; cz <= c1z; cz++) {
      const mx = (cx + 0.5) * CELL, mz = (cz + 0.5) * CELL;
      if (mx < this.box.min.x - CELL || mx > this.box.max.x + CELL || mz < this.box.min.z - CELL || mz > this.box.max.z + CELL) continue;
      const d = Math.hypot(mx - cam.x, mz - cam.z);
      if (d < reach + CELL * 0.71) want.push([d, cx, cz]);
    }
    want.sort((a, b) => a[0] - b[0]);
    const t0 = performance.now();
    for (const [, cx, cz] of want) {
      if (this.cells.has(cx + ',' + cz)) continue;
      if (performance.now() - t0 > 6) break; // keep frames smooth
      this.genCell(cx, cz); made++;
    }
    // How tall, and how much of the lawn has gone over to weeds. Both are read every frame, so the sliders
    // show at once on grass that is already scattered.
    const F = this.v.S.fx;
    const hk = THREE.MathUtils.clamp((F.grassHeight ?? 0.07) / BASE_H, 0.25, 4);
    const flowers = (F.grassFlowers ?? 0) * MOST_FLOWERS, weeds = (F.grassWeeds ?? 0) * MOST_WEEDS;
    const grown = [this.part(0), weeds > 0.001 ? this.part(1) : this.parts[1], flowers > 0.001 ? this.part(2) : this.parts[2]];
    const mix = (flowers !== this.lastFlowers || weeds !== this.lastWeeds || hk !== this.lastHk);
    this.lastFlowers = flowers; this.lastWeeds = weeds; this.lastHk = hk;
    if (!moved && !made && !mix) { this.mesh.visible = true; return; }
    if (moved) this.last.copy(cam);
    for (const P of grown) P.n = 0;
    for (const [, cx, cz] of want) {
      const a = this.cells.get(cx + ',' + cz); if (!a) continue;
      for (let i = 0; i < a.length; i += 7) {
        if (Math.hypot(a[i] - cam.x, a[i + 2] - cam.z) > reach) continue;
        const r = a[i + 6];
        const P = grown[r < flowers ? 2 : r > 1 - weeds ? 1 : 0];
        if (!P.mesh || P.n >= P.max) continue;
        const sc = a[i + 4];
        _q.setFromAxisAngle(UP, a[i + 3]);
        _s.set(sc * P.wide, sc * (1 + (hk - 1) * P.hk), sc * P.wide);
        _m.compose(_v.set(a[i], a[i + 1], a[i + 2]), _q, _s).toArray(P.M, P.n * 16);
        P.C[P.n * 3] = P.C[P.n * 3 + 1] = P.C[P.n * 3 + 2] = a[i + 5] * P.bright;
        P.n++;
      }
      if (grown[0].n >= grown[0].max) break;
    }
    for (const P of this.parts) {
      if (!P.mesh) continue;
      P.mesh.count = P.n || 0;
      P.mesh.visible = P.mesh.count > 0;
      P.mesh.instanceMatrix.needsUpdate = true; P.mesh.instanceColor.needsUpdate = true;
    }
    if (made || mix) this.v.requestRender();
  }
}
