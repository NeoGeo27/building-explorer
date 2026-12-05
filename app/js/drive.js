// Driving the cars placed from the object library (props.js), in walk mode.
// Walk up to a car and press E to get in; W/S drive and brake (then reverse), A/D steer, Space is the handbrake,
// Q swaps the chase camera for the driver's seat, E gets out (on the driver's side when there is room).
// The car is a simple arcade vehicle: speed along its heading, bicycle-model steering that tightens at low speed,
// four ground rays (one per wheel) for height, pitch and roll, and rays from the body to its outline that stop
// it at walls, glass, other cars and kerbs that are too high. People in its way get out of the way.
// While a car is driven its wheels are rigged to spin and steer: found by shape (round, low, at the corners),
// parts shared by all four wheels split per wheel, and everything put back as it was on getting out, so the
// placed model (and any GLB export) is unchanged.
import * as THREE from 'three';
import { isPlantHit } from './damage.js';
const _pn = new THREE.Vector3();

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), GRAVITY = 9.81, REACH = 1.6;
const LOCK = 0.62; // road wheel angle at full lock (about 35°)
const KICK = 0.62; // seconds per push when a scooter rider kicks off
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Per car: top speed and acceleration (m/s, m/s²), which way its nose points in the file (+1 = +z), and the
// driver's side ('right' for right-hand drive).
const SPEC = {
  // tail: taillight height and distance out from the middle; pipes: exhaust outlets [x across, height].
  'subaru-legacy-wagon': { top: 30, accel: 4.6, front: 1, seat: 'right', drive: 'awd', tail: { y: 0.88, x: 0.62 }, pipes: [[0.38, 0.29]] },
  'bmw-m5-e39': { top: 36, accel: 6, front: -1, seat: 'left', drive: 'rwd', tail: { y: 0.8, x: 0.62 }, pipes: [[0.5, 0.26], [0.58, 0.26], [-0.5, 0.26], [-0.58, 0.26]] },
  'cyberpunk-car': { top: 42, accel: 7.5, front: 1, seat: 'left', drive: 'rwd', tail: { y: 0.71, x: 0.55 }, pipes: [[0.28, 0.32], [-0.28, 0.32]] },
  // The two vehicles added later. Both are modelled lying along X and are turned to face +z when packed, so
  // the nose is +z like the Subaru's.
  'vehicle-hiace-2005': { top: 34, accel: 3.6, front: 1, seat: 'right', drive: 'rwd', tail: { y: 0.95, x: 0.7 }, pipes: [[0.42, 0.3]] },
  'vehicle-wagon-1994': { top: 33, accel: 4.2, front: 1, seat: 'left', drive: 'rwd', tail: { y: 0.82, x: 0.72 }, pipes: [[0.45, 0.28]] },
  // The Wakefield Road scene's own cars (right-hand drive).
  'scene-tesla': { top: 44, accel: 8, front: 1, seat: 'right', drive: 'awd', electric: true, tail: { y: 0.84, x: 0.62 }, pipes: [] },
  'scene-suv': { top: 32, accel: 4.2, front: -1, seat: 'right', drive: 'awd', tail: { y: 1.02, x: 0.78 }, pipes: [[0.45, 0.32]] },
  'scene-jeep': { top: 28, accel: 3.8, front: -1, seat: 'right', drive: 'awd', tail: { y: 0.98, x: 0.7 }, pipes: [[0.4, 0.36]] },
  'scene-ford': { top: 34, accel: 5, front: 1, seat: 'right', drive: 'fwd', tail: { y: 0.82, x: 0.68 }, pipes: [[0.4, 0.28]] },
  // bike: ridden standing up (rigBike, the rider shown on the deck); electric: a motor whine, no exhaust.
  // animal: a mount. Ridden sitting on its back; it runs on two legs (its own run cycle, in time with its speed)
  // and has no engine, lamps, exhaust or tyres.
  'giant-kiwi': { top: 11, accel: 5, front: 1, seat: 'left', drive: 'fwd', bike: true, animal: true, tail: null, pipes: [] },
  'electric-scooter': { top: 7, accel: 2.4, front: 1, seat: 'left', drive: 'fwd', bike: true, electric: true, tail: { y: 0.2, x: 0, single: true }, pipes: [] },
};
const DEFAULT = { top: 28, accel: 4.5, front: 1, seat: 'left', drive: 'fwd', tail: { y: 0.85, x: 0.6 }, pipes: [[0.4, 0.28]] };
// Tyre marks: dark rubber strips laid on the ground behind skidding wheels, kept in one ring buffer of quads
// (the oldest are reused once it is full). Faint and short-lived: each fades out over its last 8 s and is gone
// 20 s after it was laid; all are cleared when the model changes.
const MARK_LIFE = 20, MARK_FADE = 8;
class TyreMarks {
  constructor(scene, n = 1500) {
    this.n = n; this.count = 0; this.born = new Float64Array(n); this.alpha = new Float32Array(n); this.checkT = 0;
    this.pos = new Float32Array(n * 12); this.col = new Float32Array(n * 16);
    const idx = new Uint32Array(n * 6);
    for (let i = 0; i < n; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, // strips wind either way (cars face +z or -z, forward or reverse)
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.mesh.name = '__tyremarks'; this.mesh.frustumCulled = false; this.mesh.userData.noAO = true; this.mesh.raycast = () => {}; this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }
  // One strip from a to b (world points on the ground), w wide, across the direction `side`.
  add(a, b, side, w, alpha) {
    const i = this.count % this.n, h = w / 2, P = this.pos, C = this.col;
    const pts = [[a, -h], [a, h], [b, -h], [b, h]];
    pts.forEach(([p, o], k) => { P.set([p.x + side.x * o, p.y + 0.012, p.z + side.z * o], i * 12 + k * 3); C.set([0.05, 0.047, 0.043, alpha], i * 16 + k * 4); });
    this.born[i] = performance.now() / 1000; this.alpha[i] = alpha;
    this.count++;
    const g = this.mesh.geometry; g.setDrawRange(0, Math.min(this.count, this.n) * 6);
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
  }
  clear() { this.count = 0; this.mesh.geometry.setDrawRange(0, 0); }
  // Twice a second: fade the marks near the end of their life, and drop them all once the newest has gone.
  update(dt, viewer) {
    if (!this.count) return;
    this.checkT -= dt; if (this.checkT > 0) return;
    this.checkT = 0.5;
    const now = performance.now() / 1000, m = Math.min(this.count, this.n), C = this.col;
    let changed = false, alive = 0;
    for (let i = 0; i < m; i++) {
      const age = now - this.born[i];
      if (age < MARK_LIFE - MARK_FADE) { alive++; continue; }
      const a = this.alpha[i] * Math.max(0, (MARK_LIFE - age) / MARK_FADE);
      if (a > 0) alive++;
      if (C[i * 16 + 3] === a) continue;
      for (let k = 0; k < 4; k++) C[i * 16 + k * 4 + 3] = a;
      changed = true;
    }
    if (!alive) { this.clear(); viewer.requestRender(); return; }
    if (changed) { this.mesh.geometry.attributes.color.needsUpdate = true; viewer.requestRender(); }
  }
}

// A soft round glow for the lamps (drawn additively, so it brightens whatever is behind it).
let GLOW = null;
function glowTexture() {
  if (GLOW) return GLOW;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.85)'); g.addColorStop(0.45, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  GLOW = new THREE.CanvasTexture(c); return GLOW;
}

// ---------- Wheels ----------
// The axis a set of points is thinnest along (a wheel's axle): the eigenvector of their covariance with the
// smallest eigenvalue (Jacobi rotations on the 3×3 matrix).
// How far a wheel is turned about the vertical, from its points [x, y, z, ...] in the car's frame: the angle
// whose rectangle seen from above is smallest, taking the longer side as the rolling direction (along z).
export function wheelTurn(pts) {
  const n = pts.length / 3;
  const area = (a) => {
    const c = Math.cos(a), s = Math.sin(a); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) { const x = pts[i * 3], z = pts[i * 3 + 2], u = x * c - z * s, w = x * s + z * c; if (u < x0) x0 = u; if (u > x1) x1 = u; if (w < z0) z0 = w; if (w > z1) z1 = w; }
    return [(x1 - x0) * (z1 - z0), x1 - x0, z1 - z0];
  };
  let best = 0, bestA = Infinity;
  for (let d = -45; d < 45; d += 0.5) { const a = d * Math.PI / 180, [A] = area(a); if (A < bestA) { bestA = A; best = a; } }
  for (let k = 0, step = 0.25 * Math.PI / 180; k < 6; k++, step /= 2) for (const a of [best - step, best + step]) { const [A] = area(a); if (A < bestA) { bestA = A; best = a; } }
  // Turning the points by `best` lays the wheel square; if it then rolls along x, it is a quarter turn more.
  const [, wx, wz] = area(best); if (wx > wz) best += best > 0 ? -Math.PI / 2 : Math.PI / 2;
  const turn = best; // in three.js terms the wheel stands at rotation.y = turn; the rig undoes it
  return Math.abs(turn) < 0.6 * Math.PI / 180 ? 0 : turn;
}

// Car frame: x across, y up from the ground, z along the length (props.js stands each car on its base, centred).
// Each wheel gets: a steer joint at its centre (turns about the vertical), a spin joint inside it (turns about
// the car's cross axis), and inside that the wheel's parts, turned so their own axle lies along that cross axis
// (some models come with the front wheels already steered).
function rigWheels(node, size) {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert(), W = size.x;
  const parts = [];
  node.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position || !o.visible) return;
    const g = o.geometry, P = g.attributes.position, I = g.index, n = (I ? I.count : P.count) / 3;
    if (n > 6000) return;
    const M = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const quads = new Map(); let low = true;
    for (let t = 0; t < n && low; t++) {
      let cx = 0, cz = 0, ymax = -Infinity;
      const cs = [];
      for (let k = 0; k < 3; k++) { const v = new THREE.Vector3().fromBufferAttribute(P, I ? I.getX(t * 3 + k) : t * 3 + k).applyMatrix4(M); cs.push(v); cx += v.x / 3; cz += v.z / 3; ymax = Math.max(ymax, v.y); }
      if (ymax > 0.95) { low = false; break; }
      const q = (cx > 0 ? 1 : 0) + (cz > 0 ? 2 : 0);
      if (!quads.has(q)) quads.set(q, { tris: [], box: new THREE.Box3(), pts: [] });
      const Q = quads.get(q); Q.tris.push(t);
      for (const v of cs) { Q.box.expandByPoint(v); Q.pts.push(v.x, v.y, v.z); }
    }
    if (!low) return;
    const ok = [...quads.values()].every((Q) => { const s = Q.box.getSize(_w), c = Q.box.getCenter(_v); return s.x <= 0.55 && s.z <= 0.9 && Math.abs(c.x) > W / 2 - 0.6 && Math.abs(c.z) > 0.6; });
    if (ok) parts.push({ o, quads, multi: quads.size > 1 });
  });
  // Tyres: round outlines at least 0.4 m across, one per corner (the largest there).
  const centre = new Map(), radius = new Map();
  for (const p of parts) for (const [q, Q] of p.quads) {
    const s = Q.box.getSize(_w), across = Math.max(s.z, s.x);
    if (s.y >= 0.4 && across >= 0.3 && (!radius.has(q) || s.y / 2 > radius.get(q))) { centre.set(q, Q.box.getCenter(new THREE.Vector3())); radius.set(q, s.y / 2); }
  }
  if (centre.size !== 4) return null;
  // Only parts that sit on the wheels found (not wheel arches or sills that happen to be low).
  // Every piece must lie within that tyre's height and close to its centre: a fuel flap or marker light just
  // above a wheel is part of the body.
  const use = parts.filter((p) => !(Array.isArray(p.o.material) && p.o.geometry.groups.length > 1 && p.multi) &&
    [...p.quads].every(([q, Q]) => {
      if (!centre.has(q)) return false;
      const c = centre.get(q), r = radius.get(q), m = Q.box.getCenter(_v);
      return m.clone().setY(0).distanceTo(_w.copy(c).setY(0)) < 0.35 && Q.box.min.y >= c.y - r - 0.05 && Q.box.max.y <= c.y + r + 0.05 && Math.abs(m.y - c.y) < r * 0.5;
    }));
  const wheels = new Map();
  for (const [q, c] of centre) {
    const pts = []; for (const p of use) { const Q = p.quads.get(q); if (Q) for (const x of Q.pts) pts.push(x); }
    // A wheel modelled turned (parked on lock) is straightened before it spins. Its angle comes from the
    // tightest rectangle round it seen from above, which is exact for a tyre; a fraction of a degree is
    // treated as straight. (The average spread of its points is thrown off by spokes and rims by a degree or
    // two, enough to make a wheel wobble as it spins.)
    const turn = pts.length >= 9 ? wheelTurn(pts) : 0;
    const steer = new THREE.Group(), spin = new THREE.Group(), fit = new THREE.Group();
    steer.name = '__wheel'; steer.position.copy(c); steer.add(spin); spin.add(fit); node.add(steer);
    wheels.set(q, { steer, spin, fit, turn, x: c.x, z: c.z, r: radius.get(q) });
  }
  node.updateMatrixWorld(true);
  const moved = [], made = [], hidden = [];
  for (const p of use) {
    if (!p.multi) { const q = p.quads.keys().next().value; moved.push([p.o, p.o.parent]); wheels.get(q).fit.attach(p.o); continue; }
    // Shared by several wheels: one copy per wheel drawing only its own triangles, standing exactly where the
    // original does (same parent, same transform), then moved into that wheel's joint.
    const g = p.o.geometry, I = g.index;
    for (const [q, Q] of p.quads) {
      const idx = new Uint32Array(Q.tris.length * 3);
      Q.tris.forEach((t, j) => { for (let k = 0; k < 3; k++) idx[j * 3 + k] = I ? I.getX(t * 3 + k) : t * 3 + k; });
      const sub = new THREE.BufferGeometry();
      for (const name in g.attributes) sub.setAttribute(name, g.attributes[name]);
      sub.setIndex(new THREE.BufferAttribute(idx, 1));
      if (g.boundingSphere) sub.boundingSphere = g.boundingSphere.clone();
      const m = new THREE.Mesh(sub, p.o.material);
      m.name = p.o.name; m.castShadow = p.o.castShadow; m.receiveShadow = p.o.receiveShadow; m.renderOrder = p.o.renderOrder; m.userData = { ...p.o.userData };
      m.position.copy(p.o.position); m.quaternion.copy(p.o.quaternion); m.scale.copy(p.o.scale);
      p.o.parent.add(m); m.updateMatrixWorld(true);
      wheels.get(q).fit.attach(m);
      made.push(m);
    }
    hidden.push(p.o); p.o.visible = false;
  }
  // Straighten each wheel about its centre so its axle lies across the car.
  for (const w of wheels.values()) w.fit.rotation.y = -w.turn;
  node.updateMatrixWorld(true);
  const list = [...wheels.values()];
  return {
    wheels: list,
    restore() {
      for (const w of list) { w.steer.rotation.set(0, 0, 0); w.spin.rotation.set(0, 0, 0); w.fit.rotation.set(0, 0, 0); }
      node.updateMatrixWorld(true);
      for (const [o, parent] of moved) parent.attach(o);
      for (const m of made) {
        m.parent?.remove(m);
        for (const name of Object.keys(m.geometry.attributes)) m.geometry.deleteAttribute(name); // shared with the original
        m.geometry.dispose();
      }
      for (const o of hidden) o.visible = true;
      for (const w of list) node.remove(w.steer);
      node.updateMatrixWorld(true);
    },
  };
}

// A stand-up scooter, prepared with named parts (tools/vehicles.mjs): Frame, Steer (pivoting about the tilted
// steering axis, carrying Fork and Wheel_F) and Wheel_R. Wheels spin about their own x; the column turns about
// Steer's own y. Also finds the deck the rider stands on and the two grips (in Fork's frame, so the hands follow
// the bars).
function rigBike(node) {
  const steer = node.getObjectByName('Steer'), wf = node.getObjectByName('Wheel_F'), wr = node.getObjectByName('Wheel_R');
  const fork = node.getObjectByName('Fork'), frame = node.getObjectByName('Frame');
  if (!steer || !wf || !wr) return null;
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const loc = (o) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(inv);
  const F = loc(wf), R = loc(wr);
  wf.geometry?.computeBoundingBox?.(); const r = wf.geometry?.boundingBox ? (wf.geometry.boundingBox.max.y - wf.geometry.boundingBox.min.y) / 2 : 0.11;
  // Grips: the outermost points along the top of the bars.
  let grips = [new THREE.Vector3(0.22, 1.1, 0.3), new THREE.Vector3(-0.22, 1.1, 0.3)];
  if (fork?.geometry) {
    const P = fork.geometry.attributes.position, M = new THREE.Matrix4().multiplyMatrices(inv, fork.matrixWorld), v = new THREE.Vector3();
    let top = -Infinity, wide = 0;
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M); top = Math.max(top, v.y); wide = Math.max(wide, Math.abs(v.x)); }
    const acc = [new THREE.Vector3(), new THREE.Vector3()], n = [0, 0];
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M); if (v.y > top - 0.1 && Math.abs(v.x) > wide - 0.09) { const k = v.x > 0 ? 0 : 1; acc[k].add(v); n[k]++; } }
    if (n[0] && n[1]) grips = acc.map((a, k) => a.divideScalar(n[k]));
    const back = new THREE.Matrix4().copy(fork.matrixWorld).invert().multiply(node.matrixWorld);
    grips = grips.map((g) => g.applyMatrix4(back)); // into Fork's own frame
  }
  // Deck: the top of the frame between the wheels, along the middle.
  let deck = { y: r * 1.4, z: (F.z + R.z) / 2 - 0.05 };
  if (frame?.geometry) {
    const P = frame.geometry.attributes.position, M = new THREE.Matrix4().multiplyMatrices(inv, frame.matrixWorld), v = new THREE.Vector3(), ys = [];
    const z0 = R.z + r + 0.08, z1 = F.z - r - 0.12;
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M); if (Math.abs(v.x) < 0.07 && v.z > z0 && v.z < z1) ys.push(v.y); }
    if (ys.length) { ys.sort((a, b) => a - b); deck = { y: ys[Math.floor(ys.length * 0.9)], z: (z0 + z1) / 2 - 0.04 }; }
  }
  const sq = steer.quaternion.clone(), fq = wf.quaternion.clone(), rq = wr.quaternion.clone();
  return {
    bike: true, steer, wf, wr, fork, F, R, r, grips, deck, sq, fq, rq,
    wheels: [{ x: 0, z: F.z, r }, { x: 0, z: R.z, r }],
    pose(spin, angle) {
      steer.quaternion.copy(sq).multiply(_q.setFromAxisAngle(_v.set(0, 1, 0), angle));
      wf.quaternion.copy(fq).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), spin));
      wr.quaternion.copy(rq).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), spin));
    },
    restore() { steer.quaternion.copy(sq); wf.quaternion.copy(fq); wr.quaternion.copy(rq); node.updateMatrixWorld(true); },
  };
}

// A mount: its run cycle, played as fast as it is going, and where the rider sits (the top of its back).
function rigAnimal(item, size) {
  const mover = item.node.getObjectByName('mover'), clip = item.asset.clips?.[0];
  const mixer = mover && clip ? new THREE.AnimationMixer(mover) : null, act = mixer ? mixer.clipAction(clip) : null;
  if (act) { act.play(); act.timeScale = 0; }
  return {
    animal: true, mixer, act, seat: new THREE.Vector3(0, size.y * 0.8, size.z * 0.01),
    wheels: [{ x: 0, z: size.z * 0.22 }, { x: 0, z: -size.z * 0.22 }], // where its feet come down
    restore() { if (mixer) { mixer.stopAllAction(); mixer.uncacheRoot(mover); } },
  };
}

// ---------- The driven car ----------
export class Drive {
  constructor(walk) {
    this.marks = new TyreMarks(walk.v.scene);
    walk.v.addEventListener('model', () => this.marks.clear());
    walk.v.addEventListener('tick', (e) => this.marks.update(e.detail.dt, walk.v));
    this.w = walk; this.car = null; this.scanT = 0; this.near = null; this.hudT = 0;
    // Parked cars knocked by the one you drive slide away and come to rest (no damage shown).
    this.knocked = []; this.krc = new THREE.Raycaster();
    walk.v.addEventListener('tick', (e) => this.slide(Math.min(0.05, e.detail.dt)));
    walk.v.addEventListener('model', () => { this.knocked = []; });
    this.rc = new THREE.Raycaster(); this.rc.firstHitOnly = true;
  }
  get active() { return !!this.car; }
  get v() { return this.w.v; }
  cars() { return (this.w.props?.items || []).filter((i) => (i.asset.kind === 'car' || i.asset.kind === 'mount') && !i.fall && i.node.visible && i.node.parent && (!i.car || ['ok', 'dented', 'smoking'].includes(i.car.state))); }
  // The car whose side you stand beside (within REACH of its outline), if any.
  nearest(pos) {
    let best = null, bd = REACH;
    for (const it of this.cars()) {
      const size = it.node.userData.size; if (!size) continue;
      it.node.updateMatrixWorld(true);
      const c = new THREE.Vector3().setFromMatrixPosition(it.node.matrixWorld);
      if (Math.abs(pos.y - c.y) > 1.6) continue;
      const dx = pos.x - c.x, dz = pos.z - c.z, s = Math.sin(it.yaw), co = Math.cos(it.yaw);
      const lx = co * dx - s * dz, lz = s * dx + co * dz; // into the car's frame
      const d = Math.hypot(Math.max(0, Math.abs(lx) - size.x / 2), Math.max(0, Math.abs(lz) - size.z / 2));
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }
  // While walking: is there a car to get into? (checked a few times a second)
  scan(dt) {
    this.scanT -= dt; if (this.scanT > 0) return;
    this.scanT = 0.2;
    const n = this.w.active && !this.car ? this.nearest(this.w.pos) : null;
    if (n !== this.near) { this.near = n; this.emit(); }
  }
  toggle() {
    if (this.car) return this.getOut();
    const it = this.nearest(this.w.pos);
    if (!it) { this.w.dispatchEvent(new CustomEvent('notice', { detail: 'Walk up to a car placed from Scene › Objects, then press E to drive it.' })); return false; }
    return this.getIn(it);
  }
  emit() { this.w.dispatchEvent(new CustomEvent('drive', { detail: { driving: !!this.car, near: this.near?.asset.name || null, name: this.car?.item.asset.name || null, ride: !!(this.car || this.near) && !!SPEC[(this.car?.item || this.near)?.asset.id]?.bike, kmh: this.car ? Math.round(Math.abs(this.car.speed) * 3.6) : 0 } })); }

  getIn(item) {
    const w = this.w, v = this.v, props = w.props, spec = SPEC[item.asset.id] || DEFAULT;
    props.untag(item);
    props.select?.(null);
    const node = item.node, size = new THREE.Vector3().copy(node.userData.size); // userData is copied as plain JSON
    const own = new Set(); node.traverse((o) => { if (o.isMesh) own.add(o); });
    const saved = []; for (const m of own) { saved.push([m, m.userData.noCollide]); m.userData.noCollide = true; } // your own car never blocks your rays
    const rig = spec.animal ? rigAnimal(item, size) : spec.bike ? rigBike(node) : rigWheels(node, size);
    node.updateMatrixWorld(true);
    const p = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    // Wheel contact points: from the rig, or near the corners (a scooter's two wheels sit in the middle).
    const wx = spec.bike ? 0.04 : rig ? Math.max(...rig.wheels.map((r) => Math.abs(r.x))) : size.x / 2 - 0.25;
    const zs = rig ? rig.wheels.map((r) => r.z) : [size.z / 2 - 0.9, -(size.z / 2 - 0.9)];
    const zf = Math.max(...zs), zb = Math.min(...zs), rear = spec.front > 0 ? zb : -zf; // rear axle, metres ahead of the middle (negative)
    this.car = { item, spec, node, size, own, saved, rig, p, y: p.y, vy: 0, yaw: item.yaw, speed: 0, steer: 0, pitch: 0, roll: 0, spin: 0,
      wx, zf, zb, rear, wheelbase: spec.bike ? Math.max(0.6, zf - zb) : Math.max(1.5, zf - zb), lean: 0, boxes: null, list: [], listAt: new THREE.Vector3(1e9, 0, 0), listT: 0, crashT: 0, lookOff: 0, lookT: 9, prevYaw: w.yaw, camYaw: null, grounded: true };
    w.setArmed?.(false); w.aiming = false; w.adsK = 0; w.vm.group.visible = false; w.wingsOut = false;
    w.robot.setVisible(!!spec.bike && w.thirdPerson); // on a scooter you stay in view, standing on the deck
    w.pitch = w.thirdPerson ? -0.16 : 0;
    w.sound.ensure();
    this.engine = spec.animal ? null : (spec.electric ? w.sound.motorLoop?.(p) : w.sound.engineLoop?.(p)) || null;
    this.lamps(this.car);
    this.near = null;
    v.shadowsDirty();
    this.update(0.001);
    this.emit();
    w.dispatchEvent(new Event('change'));
    return true;
  }
  // force: leave whatever the speed (walk mode is ending).
  getOut(force = false) {
    const C = this.car; if (!C) return false;
    const w = this.w, v = this.v;
    if (!force && Math.abs(C.speed) > 3) { w.dispatchEvent(new CustomEvent('notice', { detail: C.spec.bike ? 'Slow down to step off (S brakes).' : 'Slow down to get out (S brakes).' })); return false; }
    // A place to stand: the driver's side, then the other side, behind, in front.
    const fwd = this.forward(C), right = _w.crossVectors(fwd, UP).normalize().clone(), seat = C.spec.seat === 'right' ? 1 : -1;
    const c = C.p.clone(), out = [right.clone().multiplyScalar(seat * (C.size.x / 2 + 0.55)), right.clone().multiplyScalar(-seat * (C.size.x / 2 + 0.55)), fwd.clone().multiplyScalar(-(C.size.z / 2 + 0.6)), fwd.clone().multiplyScalar(C.size.z / 2 + 0.6)];
    let spot = null;
    for (const o of out) {
      const s = c.clone().add(o), from = c.clone().setY(C.y + 1);
      if (this.ray(from, o.clone().normalize(), o.length() + 0.3)) continue;
      const f = w.floorBelow(s.x, C.y + 0.5, s.z);
      if (f === null || Math.abs(f - C.y) > 0.6) continue;
      spot = s.setY(f); break;
    }
    if (!spot) spot = c.clone().add(out[0]).setY(C.y);
    this.engine?.stop(); this.engine = null; this.honk(false);
    this.unlamp(C);
    C.rig?.restore();
    for (const [m, nc] of C.saved) { if (nc === undefined) delete m.userData.noCollide; else m.userData.noCollide = nc; }
    // Parked where it stopped, upright, and a breakable vehicle again.
    const item = C.item;
    item.yaw = THREE.MathUtils.euclideanModulo(C.yaw, Math.PI * 2);
    item.local = v.model.worldToLocal(C.p.clone().setY(C.y));
    this.car = null;
    w.props.settle(item); w.props.changed();
    w.pos.copy(spot); w.floorY = spot.y; w.vy = 0; w.grounded = true; w.vel.set(0, 0, 0);
    w.yaw = Math.atan2(-fwd.x, -fwd.z); w.orbitYaw = 0; w.pitch = w.thirdPerson ? -0.12 : 0; w.facing = w.yaw;
    w.robot.group.rotation.set(0, w.yaw, 0); w.robot.unride?.(); w.robot.setVisible(w.thirdPerson && w.active);
    w.dirty = true; w.snapCam = true;
    v.shadowsDirty(); v.requestRender();
    this.emit();
    w.dispatchEvent(new Event('change'));
    return true;
  }

  // ---------- Tyre marks ----------
  // h: the ground height under each wheel [front +x, front -x, rear +x, rear -x] (as measured this frame).
  tyreMarks(C, h, { spin, lock, hand, corner }) {
    if (C.spec.animal) return;
    const f = C.spec.front, m = C.node.matrixWorld, side = new THREE.Vector3(Math.cos(C.yaw), 0, -Math.sin(C.yaw));
    const wheels = C.spec.bike ? [[0, C.zf], null, [0, C.zb], null] : [[C.wx, C.zf], [-C.wx, C.zf], [C.wx, C.zb], [-C.wx, C.zb]];
    C.markPrev ||= [null, null, null, null];
    const w = C.spec.bike ? 0.04 : Math.max(0.12, (C.rig?.wheels[0]?.r || 0.31) * 0.45);
    // In lying snow every wheel presses a track, skidding or not.
    const snow = this.w.v.snowPrints;
    C.snowPrev ||= [null, null, null, null];
    wheels.forEach((wh, i) => {
      if (!wh) return;
      if (snow?.on && C.grounded) {
        const p = new THREE.Vector3(wh[0], 0, wh[1]).applyMatrix4(m), q = C.snowPrev[i];
        if (!q) C.snowPrev[i] = p;
        else { const d = p.distanceTo(q); if (d > 2.5) C.snowPrev[i] = p; else if (d > 0.08) { snow.track(q, p, C.spec.bike ? 0.07 : w * 1.6, i); C.snowPrev[i] = p; } }
      } else C.snowPrev[i] = null;
    });
    wheels.forEach((wh, i) => {
      if (!wh) return;
      const [x, z] = wh;
      const rear = z * f < 0, driven = C.spec.drive === 'awd' || (C.spec.drive === 'rwd') === rear;
      const k = Math.max(lock, driven ? spin : 0, rear ? hand : 0, corner * (rear ? 1 : 0.7));
      if (k < 0.3 || !C.grounded) { C.markPrev[i] = null; return; } // only a real skid marks the ground
      const p = new THREE.Vector3(x, 0, z).applyMatrix4(m); p.y = h[i] ?? C.y;
      const q = C.markPrev[i];
      if (!q) { C.markPrev[i] = p; return; }
      const d = p.distanceTo(q);
      if (d < 0.12) return;
      if (d < 2) this.marks.add(q, p, side, w, Math.min(0.38, 0.09 + 0.3 * (k - 0.3)));
      C.markPrev[i] = p;
    });
  }

  // ---------- Lamps, exhaust, horn ----------
  // Where the rear of the body is at (x, y) in the car's frame: a ray from behind onto the car's own surface.
  rearPoint(C, lx, ly) {
    const f = C.spec.front, end = -f * C.size.z / 2, m = C.node.matrixWorld;
    const o = new THREE.Vector3(lx, ly, end - f * 0.6).applyMatrix4(m), to = new THREE.Vector3(lx, ly, end + f * 0.8).applyMatrix4(m);
    const rc = new THREE.Raycaster(o, to.clone().sub(o).normalize(), 0, 1.4);
    const hit = rc.intersectObjects([...C.own].filter((x) => x.visible), false)[0];
    const local = hit ? C.node.worldToLocal(hit.point.clone()) : new THREE.Vector3(lx, ly, end);
    local.z -= f * 0.035; // just proud of the lens
    return local;
  }
  // rearPoint, the other way about: the lens is found by feeling for the nose from in front of it.
  nosePoint(C, lx, ly) {
    const f = C.spec.front, end = f * C.size.z / 2, m = C.node.matrixWorld;
    const o = new THREE.Vector3(lx, ly, end + f * 0.6).applyMatrix4(m), to = new THREE.Vector3(lx, ly, end - f * 0.8).applyMatrix4(m);
    const rc = new THREE.Raycaster(o, to.clone().sub(o).normalize(), 0, 1.4);
    const hit = rc.intersectObjects([...C.own].filter((x) => x.visible), false)[0];
    const local = hit ? C.node.worldToLocal(hit.point.clone()) : new THREE.Vector3(lx, ly, end);
    local.z += f * 0.035; // just proud of the lens
    return local;
  }
  lamps(C) {
    if (C.spec.animal) { C.tail = null; C.rev = null; C.pipes = null; C.head = null; return; }
    const t = C.spec.tail, map = glowTexture();
    const at = (local, color) => {
      const mat = new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 });
      const sp = new THREE.Sprite(mat); sp.position.copy(local); sp.name = '__lamp'; sp.userData.noAO = true; sp.raycast = () => {};
      sp.renderOrder = 7; C.node.add(sp); return sp;
    };
    const lamp = (lx, ly, color) => at(this.rearPoint(C, lx, ly), color);
    C.tail = t.single ? [lamp(0, t.y, new THREE.Color(2.2, 0.05, 0.03))] : [lamp(t.x, t.y, new THREE.Color(2.2, 0.05, 0.03)), lamp(-t.x, t.y, new THREE.Color(2.2, 0.05, 0.03))];
    C.rev = t.single ? [] : [lamp(t.x - 0.16, t.y - 0.04, new THREE.Color(1.6, 1.6, 1.5)), lamp(-(t.x - 0.16), t.y - 0.04, new THREE.Color(1.6, 1.6, 1.5))];
    // Headlamps: a pair at the nose, set as far apart as the body allows. Off until asked for.
    const h = C.spec.head || { y: Math.max(0.42, t.y - 0.12), x: Math.min(C.size.x / 2 - 0.16, t.x + 0.05) };
    C.head = C.spec.bike ? [at(this.nosePoint(C, 0, h.y), new THREE.Color(2.4, 2.3, 2.05))]
      : [at(this.nosePoint(C, h.x, h.y), new THREE.Color(2.4, 2.3, 2.05)), at(this.nosePoint(C, -h.x, h.y), new THREE.Color(2.4, 2.3, 2.05))];
    C.headAt = h; C.beams = null; C.headOn = false; C.headK = 0;
    C.pipes = C.spec.pipes.map(([x, y]) => this.rearPoint(C, x, y).setY(y));
    C.puffT = 0; C.brakeK = 0; C.revK = 0;
  }
  // The beams that light the road. Made the first time they are switched on rather than with the rest of the
  // lamps: two more lights in the scene make every material compile again, and a driver who never turns them on
  // should not pay for them. Once made they stay, dimmed to nothing, so switching them is free after that.
  beams(C) {
    if (C.beams || C.spec.animal) return C.beams;
    const f = C.spec.front, h = C.headAt || { y: 0.6, x: 0.6 };
    C.beams = (C.spec.bike ? [0] : [h.x, -h.x]).map((lx) => {
      const l = new THREE.SpotLight(0xfff2de, 0, 46, 0.56, 0.6, 1.4);
      l.castShadow = false; l.position.copy(this.nosePoint(C, lx, h.y));
      l.target.position.copy(l.position).add(new THREE.Vector3(lx * 0.5, -1.6, f * 12));
      C.node.add(l); C.node.add(l.target);
      return l;
    });
    return C.beams;
  }
  // Headlamps on or off. Returns what they ended up as, so the caller can say so.
  setHeadlamps(on) {
    const C = this.car; if (!C || C.spec.animal) return false;
    C.headOn = !!on;
    if (C.headOn) this.beams(C);
    this.v?.requestRender?.();
    return C.headOn;
  }
  toggleHeadlamps() { return this.setHeadlamps(!this.car?.headOn); }
  unlamp(C) {
    for (const s of [...(C?.tail || []), ...(C?.rev || []), ...(C?.head || [])]) { s.parent?.remove(s); s.material.dispose(); }
    for (const l of C?.beams || []) { l.target.parent?.remove(l.target); l.parent?.remove(l); l.dispose(); }
    if (C) { C.tail = null; C.rev = null; C.head = null; C.beams = null; C.headOn = false; }
  }
  lampsUpdate(C, braking, reversing, dt) {
    if (!C.tail) return;
    C.brakeK += ((braking ? 1 : 0) - C.brakeK) * Math.min(1, dt * 30); // lamps come on almost at once
    C.revK += ((reversing ? 1 : 0) - C.revK) * Math.min(1, dt * 20);
    const k = C.brakeK, sz = C.spec.bike ? 0.45 : C.size.x / 1.9;
    for (const s of C.tail) { s.material.opacity = 0.45 + 0.55 * k; s.scale.setScalar((0.2 + 0.15 * k) * sz); }
    for (const s of C.rev) { s.material.opacity = 0.9 * C.revK; s.scale.setScalar(0.17 * sz); s.visible = C.revK > 0.02; }
    if (C.head) {
      C.headK += ((C.headOn ? 1 : 0) - C.headK) * Math.min(1, dt * 16);
      if (C.headK < 0.004 && !C.headOn) C.headK = 0;
      for (const s of C.head) { s.material.opacity = 0.95 * C.headK; s.scale.setScalar(0.3 * sz); s.visible = C.headK > 0.01; }
      for (const l of C.beams || []) l.intensity = 150 * C.headK;
    }
  }
  // Grey puffs from each tailpipe: a slow idle burble, a thicker, faster stream when you put your foot down.
  // A steady stream of thin exhaust from each pipe: many small, faint wisps (about 45 a second per pipe), laid
  // along the path the pipe moved since the last frame so the trail stays unbroken at speed. Each leaves the pipe
  // backwards, is slowed by the air within a moment, spreads and drifts up as it cools. Heavier on the throttle.
  exhaust(C, dt, thr, rpm) {
    const smoke = this.w.damage?.smoke; if (!smoke || !C.pipes) return;
    const fw = this.forward(C), back = fw.clone().multiplyScalar(-1), rate = 38 + 30 * thr;
    C.exAcc = (C.exAcc || 0) + dt * rate;
    const n = Math.min(6, Math.floor(C.exAcc)); C.exAcc -= n;
    C.pipePrev ||= [];
    C.pipes.forEach((lp, j) => {
      const p = lp.clone().applyMatrix4(C.node.matrixWorld), q = C.pipePrev[j] && C.pipePrev[j].distanceTo(p) < 3 ? C.pipePrev[j] : p;
      C.pipePrev[j] = p;
      for (let i = 0; i < n; i++) {
        const at = q.clone().lerp(p, (i + 1) / n);
        const jet = 1.2 + 2.2 * thr + Math.random() * 0.6;
        const v = back.clone().multiplyScalar(jet).addScaledVector(fw, C.speed * 0.9)
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.06 + Math.random() * 0.12, (Math.random() - 0.5) * 0.3));
        const g = 0.7 + Math.random() * 0.06, a = (0.09 + 0.09 * thr + 0.03 * (1 - rpm)) / Math.sqrt(C.pipes.length);
        smoke.emit(at, v, { life: 0.9 + Math.random() * 0.6 + 0.5 * thr, s0: 0.05, s1: 0.45 + 0.35 * thr + Math.random() * 0.15, c0: [g, g, g * 1.02, a], c1: [g + 0.1, g + 0.1, g + 0.12], buoy: 0.18, drag: 2.6 });
      }
    });
  }
  // The horn sounds while H is held. People ahead (or close by) jump out of the way.
  honk(on) {
    const C = this.car, w = this.w;
    if (!on || !C || C.spec.animal) { this.hornSnd?.stop(); this.hornSnd = null; this.emitHorn(false); return; }
    if (this.hornSnd) return;
    w.sound.ensure();
    if (C.spec.bike) { w.sound.bell?.(C.p.clone().setY(C.y + 1)); this.hornSnd = { set() {}, stop() {} }; } // a bell: ding-ding
    else this.hornSnd = w.sound.hornLoop?.(C.p.clone().setY(C.y + 0.6)) || null;
    const fw = this.forward(C);
    for (const pw of w.people?.walkers || []) {
      if (pw.dead) continue;
      const d = new THREE.Vector3(pw.pos.x - C.p.x, 0, pw.pos.z - C.p.z), dist = d.length();
      if (dist < 8 || (dist < 22 && d.dot(fw) > 0.5 * dist)) pw.hurt(d.normalize());
    }
    this.emitHorn(true);
  }
  emitHorn(on) { this.w.dispatchEvent(new CustomEvent('horn', { detail: on })); }

  // The car is gone from under you: back on foot where it was.
  abandon() {
    const C = this.car, w = this.w;
    this.honk(false); this.unlamp(C); this.car = null;
    this.engine?.stop(); this.engine = null;
    w.pos.set(C.p.x, C.y, C.p.z); w.vel.set(0, 0, 0); w.vy = 0; w.grounded = false;
    w.robot.group.rotation.set(0, w.yaw, 0); w.robot.unride?.(); w.robot.setVisible(w.thirdPerson && w.active); w.dirty = true; w.snapCam = true;
    this.emit(); w.dispatchEvent(new Event('change'));
  }

  // ---------- Rays ----------
  forward(C, yaw = C.yaw) { return new THREE.Vector3(Math.sin(yaw) * C.spec.front, 0, Math.cos(yaw) * C.spec.front); }
  // Model meshes near the car (refreshed as it moves); the ground plane is added for the wheel rays.
  nearby(C) {
    if (!C.boxes) {
      C.boxes = [];
      this.v.model?.traverse((o) => { if (o.isMesh && !C.own.has(o) && !(o.name || '').startsWith('__')) C.boxes.push([o, new THREE.Box3().setFromObject(o)]); });
    }
    if (C.p.distanceToSquared(C.listAt) > 64 || C.listT <= 0) {
      C.listAt.copy(C.p); C.listT = 1;
      const area = new THREE.Box3(new THREE.Vector3(C.p.x - 22, -Infinity, C.p.z - 22), new THREE.Vector3(C.p.x + 22, Infinity, C.p.z + 22));
      C.list = C.boxes.filter(([, b]) => b.intersectsBox(area)).map(([o]) => o);
    }
    return C.list;
  }
  ray(o, d, far, ground = false) {
    const C = this.car, rc = this.rc, v = this.v;
    const list = C ? this.nearby(C) : [];
    rc.set(o, d); rc.far = far;
    const hits = rc.intersectObjects(ground && v.groundMesh.visible ? [...list, v.groundMesh] : list, false);
    let leaf = null;
    for (const x of hits) {
      const m = Array.isArray(x.object.material) ? x.object.material[x.face?.materialIndex ?? 0] : x.object.material;
      if (m?.visible === false || x.object.userData.noCollide || !v.visibleChain(x.object)) continue;
      if (isPlantHit(x) && x.object.userData.plantMats) { // a mixed mesh (lawn + shrubs): look past its plant faces
        rc.firstHitOnly = false; const all = rc.intersectObject(x.object, false); rc.firstHitOnly = true;
        const solid = all.find((y) => !isPlantHit(y)); if (solid) { hits.push(solid); hits.sort((p, q) => p.distance - q.distance); }
      }
      if (isPlantHit(x)) { if (!leaf && d.y < -0.7 && Math.abs(x.face?.normal ? _pn.copy(x.face.normal).transformDirection(x.object.matrixWorld).y : 0) > 0.5) leaf = x; continue; }
      return x;
    }
    return leaf;
  }
  groundAt(x, y, z) {
    const h = this.ray(_v.set(x, y + 0.6, z), DOWN, 4, true);
    if (h) return h.point.y;
    const g = Math.min(this.v.bounds?.min.y ?? 0, 0); // open ground carries on past the model
    return g <= y + 0.6 && g >= y - 3.4 ? g : null;
  }
  // Would the body at (p, yaw) run into something on the side it is moving to? Returns the horizontal normal of
  // what it would hit, or null.
  blocked(C, p, yaw, dir) {
    const ex = C.size.x / 2 - 0.04, ez = C.size.z / 2 - 0.04, s = Math.sin(yaw), c = Math.cos(yaw), f = C.spec.front * dir;
    const pts = [[0, ez], [ex * 0.5, ez], [-ex * 0.5, ez], [ex, ez], [-ex, ez], [ex, ez * 0.5], [-ex, ez * 0.5], [ex, 0], [-ex, 0]];
    for (const [lx, lz0] of pts) {
      const lz = lz0 * f;
      const wx = c * lx + s * lz, wz = -s * lx + c * lz, L = Math.hypot(wx, wz);
      _w.set(wx / L, 0, wz / L);
      for (const hgt of [0.42, 0.95]) {
        const h = this.ray(_v.set(p.x, C.y + hgt, p.z), _w, L);
        if (!h) continue;
        const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).setY(0) : _w.clone().negate();
        if (n.lengthSq() < 1e-4) n.copy(_w).negate();
        n.normalize(); if (n.dot(_w) > 0) n.negate();
        this.hitObj = h.object; this.hitPt = h.point.clone();
        return n;
      }
    }
    return null;
  }

  // ---------- Knocking parked cars about ----------
  // Panels dent where the two met: the car you hit, and your own nose. Only with Damage switched on, and only
  // on a blow hard enough to have made a noise, so nudging a car into place leaves it unmarked.
  crashDents(C, impact, n, struck) {
    const D = this.w.damage;
    if (!D?.enabled || impact < 1.6 || !this.hitPt) return;
    const into = n.clone().negate().setY(0); // the way the blow travels
    if (into.lengthSq() < 1e-6) return;
    into.normalize();
    const power = THREE.MathUtils.clamp(impact / 4, 0.6, 2.6);
    if (struck) D.crash(struck, this.hitPt, into, power);
    // your own: the first panel of yours between the contact point and the middle of the car
    const mid = new THREE.Vector3(C.p.x, C.y + C.size.y * 0.45, C.p.z), back = mid.clone().sub(this.hitPt);
    const len = back.length(); if (len < 1e-3) return;
    back.divideScalar(len);
    const rc = new THREE.Raycaster(this.hitPt.clone().addScaledVector(back, -0.4), back, 0, len + 0.6);
    const mine = rc.intersectObjects([...C.own].filter((o) => o.isMesh && o.visible), false)[0];
    if (mine) D.crash(mine.object, mine.point, back, power);
  }
  knockable(obj) {
    const props = this.w.props, it = obj && props?.itemOf(obj);
    return it && it !== this.car?.item && it.asset.kind === 'car' && !it.fall ? it : null;
  }
  // motion: the way your car is going (unit); n: the face hit, pointing back at you; speed in m/s. Equal masses:
  // a head-on blow passes most of your speed on, a glancing one less, and a blow off its middle spins it.
  knock(item, C, motion, n, speed) {
    const props = this.w.props;
    let K = this.knocked.find((k) => k.item === item);
    if (!K) {
      props.untag(item); // its breakable parts would otherwise be held where it stood
      const p = props.worldPos(item), size = new THREE.Vector3().copy(item.node.userData.size || { x: 1.9, y: 1.5, z: 4.6 });
      const own = new Set(); item.node.traverse((o) => { if (o.isMesh) own.add(o); });
      K = { item, p, yaw: item.yaw, v: new THREE.Vector3(), w: 0, vy: 0, size, own, list: null };
      this.knocked.push(K);
      if (this.car) this.car.boxes = null; // its place will change: the collision lists are made again
    }
    const head = Math.abs(motion.dot(n));
    // A parked car has its brake on and weighs about what yours does: it takes well under half your speed, and
    // never more than a shove (4 m/s), so each blow moves it a little.
    const J = n.clone().negate().setY(0).normalize().multiplyScalar(speed * (0.15 + 0.35 * head)).addScaledVector(motion, speed * (1 - head) * 0.12);
    if (J.length() > 4) J.setLength(4);
    const was = K.v.length();
    K.v.add(J);
    if (K.v.length() > Math.max(was, Math.min(4, speed))) K.v.setLength(Math.max(was, Math.min(4, speed))); // never faster than a shove, nor slowed by a softer one
    const r = C.p.clone().addScaledVector(motion, C.size.z / 2).sub(K.p);
    const k2 = (K.size.x ** 2 + K.size.z ** 2) / 12;
    K.w = THREE.MathUtils.clamp(K.w + (r.z * J.x - r.x * J.z) / k2 * 0.25, -1.2, 1.2);
  }
  // Each frame: knocked cars slide on, slowing like a car with its brake on (about 0.7 g), spinning down, glancing off
  // walls and other things, then settle where they stop (saved with the scene).
  slide(dt) {
    if (!this.knocked.length || !dt) return;
    const props = this.w.props, v = this.v;
    for (let i = this.knocked.length - 1; i >= 0; i--) {
      const K = this.knocked[i], it = K.item;
      if (!it.node.parent) { this.knocked.splice(i, 1); continue; }
      const sp = K.v.length();
      if (sp > 0) K.v.multiplyScalar(Math.max(0, sp - 7 * dt) / sp);
      K.w *= Math.exp(-4 * dt); if (Math.abs(K.w) < 0.03) K.w = 0;
      if (K.v.lengthSq() < 0.0025 && !K.w && !K.vy) {
        it.yaw = THREE.MathUtils.euclideanModulo(K.yaw, Math.PI * 2);
        it.local = v.model.worldToLocal(K.p.clone());
        props.settle(it); props.changed();
        this.knocked.splice(i, 1);
        if (this.car) this.car.boxes = null;
        continue;
      }
      const p2 = K.p.clone().addScaledVector(K.v, dt), yaw2 = K.yaw + K.w * dt;
      let n = this.knockHit(K, p2, yaw2);
      // On the ground: it settles onto what is under it (stepping up a kerb, dropping off one under gravity);
      // ground much higher than its wheels can climb counts as a wall.
      const g = this.knockGround(K, p2, yaw2);
      if (!n && g !== null && g - K.p.y > 0.3) n = K.v.clone().setY(0).normalize().negate();
      if (!n) {
        if (g === null || g < p2.y - 0.01) { K.vy -= 9.8 * dt; p2.y = Math.max(g ?? -Infinity, p2.y + K.vy * dt); if (g !== null && p2.y <= g) K.vy = 0; }
        else { p2.y = g; K.vy = 0; }
      }
      if (n) {
        const into = K.v.dot(n);
        if (into < 0) K.v.addScaledVector(n, -1.5 * into); // bounce off, keeping half of the speed into it
        K.v.multiplyScalar(0.7); K.w *= 0.5;
        if (-into > 2.5) this.w.sound.crash?.(K.p.clone().setY(K.p.y + 0.5), Math.min(1, -into / 14));
      } else { K.p.copy(p2); K.yaw = yaw2; }
      props.setWorld(it.node, K.p, K.yaw, props.scaleOf(it));
    }
    v.markMotion?.(); v.requestRender();
  }
  // The highest ground under a knocked car's wheels (its four corners), or null if there is none within reach.
  knockGround(K, p, yaw) {
    if (!K.list) return null;
    const ex = K.size.x / 2 - 0.2, ez = K.size.z / 2 - 0.5, s = Math.sin(yaw), c = Math.cos(yaw), rc = this.krc, D = new THREE.Vector3(0, -1, 0);
    const list = this.v.groundMesh?.visible ? [...K.list, this.v.groundMesh] : K.list;
    let best = null;
    for (const [lx, lz] of [[ex, ez], [-ex, ez], [ex, -ez], [-ex, -ez]]) {
      rc.set(_v.set(p.x + c * lx + s * lz, p.y + 0.6, p.z - s * lx + c * lz), D); rc.far = 30;
      const h = rc.intersectObjects(list, false)[0];
      if (h && (best === null || h.point.y > best)) best = h.point.y;
    }
    return best;
  }
  // A knocked car's sides at a new place: rays out from its middle to its corners and sides, at bumper and window
  // height, against what is near (not itself, nor the car you drive while it is still touching it).
  knockHit(K, p, yaw) {
    const v = this.v;
    if (!K.list || K.p.distanceToSquared(K.listAt) > 25) {
      K.listAt = K.p.clone(); K.list = [];
      const area = new THREE.Box3(new THREE.Vector3(K.p.x - 12, -Infinity, K.p.z - 12), new THREE.Vector3(K.p.x + 12, Infinity, K.p.z + 12)), b = new THREE.Box3();
      const skip = new Set(K.own); // itself, and the car you drive (all of it, wheels included), which pushes it
      this.car?.node.traverse((o) => skip.add(o));
      v.model?.traverse((o) => { if (o.isMesh && o.visible && !skip.has(o) && !(o.name || '').startsWith('__') && !o.userData.plant && b.setFromObject(o).intersectsBox(area)) K.list.push(o); });
    }
    const ex = K.size.x / 2 - 0.05, ez = K.size.z / 2 - 0.05, s = Math.sin(yaw), c = Math.cos(yaw), rc = this.krc;
    for (const [lx, lz] of [[0, ez], [0, -ez], [ex, ez], [-ex, ez], [ex, -ez], [-ex, -ez], [ex, 0], [-ex, 0]]) {
      const wx = c * lx + s * lz, wz = -s * lx + c * lz, L = Math.hypot(wx, wz);
      _w.set(wx / L, 0, wz / L);
      for (const hgt of [0.45, 0.95]) {
        rc.set(_v.set(p.x, p.y + hgt, p.z), _w); rc.far = L;
        const h = rc.intersectObjects(K.list, false)[0];
        if (!h) continue;
        const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).setY(0) : _w.clone().negate();
        if (n.lengthSq() < 1e-4) n.copy(_w).negate();
        n.normalize(); if (n.dot(_w) > 0) n.negate();
        return n;
      }
    }
    return null;
  }

  // ---------- Every frame ----------
  update(dt) {
    const C = this.car; if (!C) return;
    if (!C.node.parent || !this.v.model) { this.abandon(); return; } // the car went (a new model, say)
    const w = this.w, v = this.v, k = w.keys, joy = w.joy, spec = C.spec;
    C.listT -= dt; C.crashT -= dt;
    // Input: keys or the touch joystick.
    const thr = Math.min(1, (k.KeyW || k.ArrowUp ? 1 : 0) + Math.max(0, joy.y)), brk = Math.min(1, (k.KeyS || k.ArrowDown ? 1 : 0) + Math.max(0, -joy.y));
    const steerIn = THREE.MathUtils.clamp((k.KeyA || k.ArrowLeft ? 1 : 0) - (k.KeyD || k.ArrowRight ? 1 : 0) - joy.x, -1, 1), hand = !!k.Space;
    let sp = C.speed;
    // A sudden start (foot down from a standstill) spins the wheels for a moment.
    if (thr > 0 && !C.thrWas && Math.abs(sp) < 2 && !spec.bike) C.launchT = 0.9;
    C.thrWas = thr > 0; C.launchT = Math.max(0, (C.launchT || 0) - dt);
    // Scooter: from (nearly) a standstill the rider kicks off the ground with the back foot a few times, then the
    // motor takes over (each push gives a shove while the foot is on the ground).
    if (spec.bike && !spec.animal) {
      if (thr > 0 && !C.kick && Math.abs(sp) < 0.8) C.kick = { t: 0, n: 3 };
      if (C.kick) {
        C.kick.t += dt;
        const i = Math.floor(C.kick.t / KICK), ph = (C.kick.t % KICK) / KICK;
        if (i >= C.kick.n || !thr) C.kick = null;
        else if (ph > 0.22 && ph < 0.62) sp += 2.8 * dt;
      }
    }
    if (thr > 0 && !C.kick) sp += sp < -0.3 ? 9 * thr * dt : spec.accel * thr * Math.max(0, 1 - sp / spec.top) * dt;
    const backTop = spec.bike ? 1.2 : 7; // a scooter only shuffles backwards
    if (brk > 0) sp -= sp > 0.3 ? (spec.bike ? 5.5 : 9) * brk * dt : 3.2 * brk * Math.max(0, 1 + sp / backTop) * dt; // brake, then reverse up to 7 m/s
    if (!thr && !brk) sp -= Math.sign(sp) * Math.min(Math.abs(sp), (0.7 + 0.012 * sp * sp) * dt); // rolling and air drag
    if (hand) sp -= Math.sign(sp) * Math.min(Math.abs(sp), 6.5 * dt);
    // Steering: full lock at parking speeds (a turning circle like a real car's, about 11 m kerb to kerb), easing
    // off with speed as a driver would; the wheel turns at about 3.5 rad/s and centres faster.
    // Reversing (never fast) keeps a little more than full lock and a quicker wheel, for tight manoeuvres.
    const back = sp < -0.1 || (brk > 0 && sp < 0.5 && !thr);
    // A scooter turns its bars much less as it speeds up (it leans into the turn instead).
    const maxSteer = spec.bike ? 0.78 / (1 + (sp / 3.5) ** 2) : back ? LOCK * 1.15 : LOCK / (1 + (sp / 15) ** 2), want = steerIn * maxSteer, rate = steerIn ? (back || spec.bike ? 5 : 3.5) : 5;
    C.steer += THREE.MathUtils.clamp(want - C.steer, -rate * dt, rate * dt);
    const yawRate = sp * Math.tan(C.steer) / C.wheelbase * (hand && Math.abs(sp) > 4 ? 1.6 : 1);
    // Move, unless the body would run into something. Like a real car the rear axle runs along the heading and
    // the body swings round it (so the front sweeps out and the rear cuts inside), not round its middle.
    const yaw2 = C.yaw + yawRate * dt, f1 = this.forward(C), f2 = this.forward(C, yaw2);
    const fm = this.forward(C, C.yaw + yawRate * dt * 0.5);
    const p2 = C.p.clone().addScaledVector(f1, C.rear).addScaledVector(fm, sp * dt).addScaledVector(f2, -C.rear);
    let hit = null;
    const dir = sp >= 0 ? 1 : -1;
    if (Math.abs(sp) > 0.01 || Math.abs(yawRate) > 1e-3) {
      hit = this.blocked(C, p2, yaw2, dir);
      // A kerb the front (or back) wheels cannot climb counts as a wall.
      if (!hit && C.grounded) {
        const s = Math.sin(yaw2), c = Math.cos(yaw2), lz = (sp >= 0) === (spec.front > 0) ? C.zf : C.zb; // the leading axle
        for (const lx of [C.wx, -C.wx]) { const gx = p2.x + c * lx + s * lz, gz = p2.z - s * lx + c * lz, g = this.groundAt(gx, C.y, gz); if (g !== null && g - C.y > 0.32) { hit = f2.clone().multiplyScalar(-dir); break; } }
      }
    }
    // Already touching something: moves that back away from it (or slide along it) are fine.
    if (hit) { const cur = this.blocked(C, C.p, C.yaw, dir); if (cur && p2.clone().sub(C.p).dot(cur) >= -1e-4 && cur.dot(hit) > 0.7) { C.p.copy(p2); C.yaw = yaw2; hit = null; } }
    // Another car parked in the way: it is knocked away (and you lose some of your speed), as in a game.
    const other = hit && Math.abs(sp) > 0.05 ? this.knockable(this.hitObj) : null;
    if (other) {
      const head = Math.abs(f2.dot(hit)), impact = Math.abs(sp) * head;
      let crashed = false;
      if (impact > 1 && C.crashT <= 0) { C.crashT = 0.4; crashed = true; w.sound.crash?.(C.p.clone().setY(C.y + 0.5), Math.min(1, impact / 14)); if (impact > 2.5) w.shake?.(Math.min(1, impact / 12)); }
      // A real blow costs you speed; at a crawl you push it along (it is given a touch more, so the two part).
      this.knock(other, C, f2.clone().multiplyScalar(dir), hit, Math.abs(sp) > 2.5 ? Math.abs(sp) : Math.abs(sp) * 1.15 + 0.15);
      if (crashed) this.crashDents(C, impact, hit, this.hitObj);
      sp *= Math.abs(sp) > 2.5 ? 0.6 : 0.93; hit = null;
    } else if (hit) {
      // Head on: stop with a bump. A glancing blow: scrape along the wall (or car), losing the speed that went into it.
      const head = Math.abs(f2.dot(hit)), impact = Math.abs(sp) * head;
      if (impact > 2.5 && C.crashT <= 0) { C.crashT = 0.4; w.sound.crash?.(C.p.clone().setY(C.y + 0.5), Math.min(1, impact / 14)); w.shake?.(Math.min(1, impact / 12)); this.crashDents(C, impact, hit, null); }
      const move = p2.clone().sub(C.p), into = move.dot(hit);
      let slid = false;
      if (head < 0.85 && into < 0) {
        const p3 = C.p.clone().add(move.addScaledVector(hit, -into - 0.01).multiplyScalar(0.85));
        if (!this.blocked(C, p3, yaw2, dir)) { C.p.copy(p3); C.yaw = yaw2; slid = true; }
      }
      if (!slid && Math.abs(yawRate) > 1e-3 && !this.blocked(C, C.p.clone().addScaledVector(hit, 0.02), yaw2, dir)) { C.p.addScaledVector(hit, 0.02); C.yaw = yaw2; slid = true; } // ease the nose away
      sp = slid ? sp * (1 - 0.7 * head) : impact > 1.5 ? -0.25 * sp : 0;
    } else { C.p.copy(p2); C.yaw = yaw2; }
    C.speed = sp;
    // Height, pitch and roll from the ground under the four wheels.
    const s = Math.sin(C.yaw), c = Math.cos(C.yaw), zF = C.zf, zB = C.zb;
    const at = (lx, lz) => this.groundAt(C.p.x + c * lx + s * lz, C.y, C.p.z - s * lx + c * lz);
    const h = [at(C.wx, zF), at(-C.wx, zF), at(C.wx, zB), at(-C.wx, zB)];
    const found = h.filter((x) => x !== null);
    if (found.length) {
      const gy = found.reduce((a, b) => a + b, 0) / found.length;
      if (C.y - gy > 0.25) { C.grounded = false; } // driving off an edge
      if (C.grounded || C.y + C.vy * dt <= gy) {
        if (!C.grounded && C.vy < -3) { w.sound.crash?.(C.p.clone().setY(gy), Math.min(0.6, -C.vy / 14)); w.shake?.(Math.min(0.6, -C.vy / 14)); }
        C.grounded = true; C.vy = 0; C.y += (gy - C.y) * Math.min(1, dt * 14);
        const fill = (x, alt) => (x === null ? (alt ?? gy) : x);
        const h0 = fill(h[0], h[1]), h1 = fill(h[1], h[0]), h2 = fill(h[2], h[3]), h3 = fill(h[3], h[2]);
        const pitch = Math.atan2((h0 + h1) / 2 - (h2 + h3) / 2, C.wheelbase), roll = Math.atan2((h0 + h2) / 2 - (h1 + h3) / 2, 2 * C.wx);
        C.pitch += (pitch - C.pitch) * Math.min(1, dt * 10);
        if (!spec.bike) C.roll += (roll - C.roll) * Math.min(1, dt * 10);
      }
    } else C.grounded = false;
    if (!C.grounded) { C.vy -= GRAVITY * dt; C.y += C.vy * dt; if (C.y < (v.bounds?.min.y ?? 0) - 40) { C.y = (v.bounds?.max.y ?? 0) + 1; C.vy = 0; } }
    // A scooter leans into turns (about atan(v·ω/g), the lean that balances the turn) and stands up again.
    if (spec.bike) { const mx = spec.animal ? 0.22 : 0.45, want = THREE.MathUtils.clamp(-Math.atan(sp * yawRate / GRAVITY), -mx, mx); C.roll += (want - C.roll) * Math.min(1, dt * 6); }
    // Body pose: heading, then the slope (nose up for the front higher, the +x side up for roll).
    const q = new THREE.Quaternion().setFromAxisAngle(UP, C.yaw)
      .multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), -C.pitch))
      .multiply(new THREE.Quaternion().setFromAxisAngle(_v.set(0, 0, 1), C.roll));
    const parent = C.node.parent; parent.updateMatrixWorld(true);
    _m.compose(_w.set(C.p.x, C.y, C.p.z), q, _v.set(1, 1, 1));
    new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(_m).decompose(C.node.position, C.node.quaternion, C.node.scale);
    C.node.updateMatrixWorld(true);
    // Wheels roll with the road and the front ones steer.
    if (C.rig?.animal) {
      // Legs in time with the ground covered; standing still it holds its pose.
      if (C.rig.act) { C.rig.act.timeScale = THREE.MathUtils.clamp(sp / 5.5, -1, 2.2); C.rig.mixer.update(dt); }
    } else if (C.rig?.bike) {
      C.spin = (C.spin + sp * dt / (C.rig.r || 0.11)) % (Math.PI * 2);
      C.rig.pose(C.spin, C.steer);
      C.node.updateMatrixWorld(true);
    } else if (C.rig) {
      C.spin = (C.spin + spec.front * sp * dt / (C.rig.wheels[0].r || 0.32)) % (Math.PI * 2);
      const R = Math.abs(C.steer) > 1e-4 ? C.wheelbase / Math.tan(C.steer) : Infinity; // turning radius at the rear axle, + to the left
      for (const wh of C.rig.wheels) {
        const front = wh.z * spec.front > 0, left = wh.x * spec.front; // how far this wheel is to the car's left
        wh.spin.rotation.x = C.spin;
        wh.steer.rotation.y = front && R !== Infinity ? Math.atan(C.wheelbase / (R - left)) : 0;
      }
      C.node.updateMatrixWorld(true);
    }
    // People in the way step aside; anyone it reaches is pushed clear and runs.
    const fw = this.forward(C), rt = new THREE.Vector3(c, 0, -s), cen = C.p.clone();
    const P = w.people;
    if (P?.walkers.length) {
      P.evict({ c: cen, u: rt, w: fw, ex: C.size.x / 2, ez: C.size.z / 2, y0: C.y - 0.3, y1: C.y + C.size.y });
      if (Math.abs(sp) > 2) for (const pw of P.walkers) {
        if (pw.dead || pw.state === 'flee') continue;
        const dx = pw.pos.x - cen.x, dz = pw.pos.z - cen.z, along = (dx * fw.x + dz * fw.z) * Math.sign(sp), side = dx * rt.x + dz * rt.z;
        if (along > 0 && along < C.size.z / 2 + 2 + Math.abs(sp) * 0.8 && Math.abs(side) < C.size.x / 2 + 1.2) pw.hurt(rt.clone().multiplyScalar(side >= 0 ? 1 : -1));
      }
    }
    // Engine: a gearbox of five ratios, revs rising through each.
    const a = Math.abs(sp), gears = [0, 6, 12, 19, 27, 36, 50];
    let gi = 0; while (gi < gears.length - 2 && a > gears[gi + 1]) gi++;
    const rpm = a < 0.3 ? 0.12 : 0.2 + 0.8 * Math.min(1, (a - gears[gi]) / (gears[gi + 1] - gears[gi]));
    // Tyres losing grip: wheelspin on a sudden start, locking up under hard braking, the handbrake, and sliding
    // through a fast corner. Each leaves rubber on the ground and squeals.
    const spin = C.launchT > 0 && thr > 0 && sp < 9 ? Math.min(1, 0.3 + C.launchT) : 0;
    const lock = brk > 0 && sp > 4 ? Math.min(1, 0.35 + sp / 14) : 0;
    const handK = hand && a > 3 ? Math.min(1, 0.4 + a / 15) : 0;
    const corner = Math.min(0.8, Math.max(0, Math.abs(yawRate) * a - 6) / 9);
    const skid = Math.min(1, Math.max(spin, lock, handK, corner) + 0.15 * (spin && lock));
    this.tyreMarks(C, h, { spin, lock, hand: handK, corner });
    if (spec.electric) this.engine?.set({ rpm: Math.min(1, a / spec.top), load: thr, skid }, cen.clone().setY(C.y + 0.3));
    else this.engine?.set({ rpm, load: thr ? 0.4 + 0.6 * thr : brk && sp > 0.3 ? 0.15 : 0.25, skid }, cen.clone().setY(C.y + 0.5));
    if (spec.animal) this.mounted(C, q, dt);
    else if (spec.bike) this.rider(C, q, dt, thr);
    // Brake lights with S (going forward) or the handbrake, reversing lights going backwards; exhaust in time
    // with the throttle; the horn follows the car.
    this.lampsUpdate(C, (brk > 0 && sp > 0.2) || hand, sp < -0.2, dt);
    this.exhaust(C, dt, thr, rpm);
    this.hornSnd?.set(cen.clone().setY(C.y + 0.6));
    // You are where the car is (minimap, sound, floor level).
    w.pos.set(C.p.x, C.y, C.p.z); w.floorY = C.y;
    this.camera(dt);
    v.shadowsDirty(true); v.markMotion(); v.requestRender();
    w.dispatchEvent(new Event('move'));
    this.hudT -= dt; if (this.hudT <= 0) { this.hudT = 0.1; this.emit(); }
  }

  // The rider on a scooter: standing on the deck, turned and leaned with it, hands on the grips (which follow
  // the bars), left foot forward and the right one behind it, turned out. Kicking off, the right foot reaches
  // down beside the deck and pushes back along the ground; stopped, it rests on the ground. In turns the upper
  // body bends further into the turn and twists toward it. Only drawn in the over-the-shoulder view.
  rider(C, q, dt, thr) {
    const w = this.w, R = w.robot, rig = C.rig;
    const show = w.thirdPerson && !!rig; R.setVisible(show); if (!show) return;
    const d = rig.deck, aH = R.ankleHeight?.() ?? 0.08, M = C.node.matrixWorld, side = -0.17; // the rider's right is -x
    const onDeck = new THREE.Vector3(-0.03, d.y + aH, d.z - 0.15);
    let rear = onDeck, drop = 0.02, lean = 0.14;
    if (C.kick) {
      const ph = (C.kick.t % KICK) / KICK, sm = (x) => x * x * (3 - 2 * x);
      const A = new THREE.Vector3(side * 0.6, d.y + aH + 0.05, d.z - 0.05), B = new THREE.Vector3(side, aH, d.z), E = new THREE.Vector3(side, aH, d.z - 0.36);
      if (ph < 0.22) rear = A.clone().lerp(B, sm(ph / 0.22));
      else if (ph < 0.62) rear = B.clone().lerp(E, sm((ph - 0.22) / 0.4));
      else { const u = (ph - 0.62) / 0.38; rear = E.clone().lerp(A, sm(u)); rear.y += 0.1 * Math.sin(Math.PI * u); }
      drop = 0.16; lean = 0.3;
    } else if (Math.abs(C.speed) < 0.25 && !thr) { rear = new THREE.Vector3(side, aH, d.z - 0.06); drop = 0.15; lean = 0.08; } // a foot down
    // Carving a turn at speed: knees give a little and the upper body leans further into the turn.
    const carve = Math.min(1, Math.abs(C.roll) / 0.3) * Math.min(1, Math.abs(C.speed) / 2);
    if (!C.kick && Math.abs(C.speed) >= 0.25) { drop += 0.08 * carve; lean += 0.06 * carve; }
    C.footR ||= onDeck.clone();
    C.footR.lerp(rear, 1 - Math.exp(-dt * (C.kick ? 30 : 9)));
    R.group.position.copy(_v.set(0, d.y, d.z - 0.01).applyMatrix4(M));
    R.group.quaternion.copy(q).multiply(_q.setFromAxisAngle(UP, Math.PI)); // the avatar faces -z
    R.group.updateMatrixWorld(true);
    // A foot on the ground stays on the ground however the scooter leans.
    const feet = [new THREE.Vector3(0.0, d.y + aH, d.z + 0.13).applyMatrix4(M), C.footR.clone().applyMatrix4(M)];
    if (C.footR.y < d.y) feet[1].y = Math.max(feet[1].y, C.y + aH * 0.9);
    const grips = rig.fork ? rig.grips.map((g) => g.clone().applyMatrix4(rig.fork.matrixWorld)) : [];
    R.ride(dt, { grips, feet, floorY: C.y, drop, lean, side: -C.roll * (0.45 + 0.45 * carve), twist: C.steer * 0.7 });
  }

  // The rider on a mount: sitting astride its back, knees forward and feet hanging at its sides, leaning into
  // turns with it. Only drawn in the over-the-shoulder view.
  mounted(C, q, dt) {
    const w = this.w, R = w.robot, rig = C.rig;
    const show = w.thirdPerson && !!rig; R.setVisible(show); if (!show) return;
    const M = C.node.matrixWorld, st = rig.seat, hip = (R.K?.hip0?.y ?? 0.95) * (R.size || 1), half = C.size.x * 0.5;
    // A little bounce with each stride.
    C.gait = ((C.gait || 0) + Math.abs(C.speed) * dt * 2.2) % (Math.PI * 2);
    const bounce = Math.min(1, Math.abs(C.speed) / 4) * 0.035 * Math.sin(C.gait * 2);
    R.group.position.copy(_v.set(0, st.y - hip + 0.06 + bounce, st.z).applyMatrix4(M));
    R.group.quaternion.copy(q).multiply(_q.setFromAxisAngle(UP, Math.PI)); // the avatar faces -z
    R.group.updateMatrixWorld(true);
    const feet = [new THREE.Vector3(half * 0.92, st.y - 0.62, st.z + 0.3).applyMatrix4(M), new THREE.Vector3(-half * 0.92, st.y - 0.62, st.z + 0.3).applyMatrix4(M)];
    const lean = 0.1 + 0.12 * Math.min(1, Math.abs(C.speed) / C.spec.top);
    R.ride(dt, { grips: [], feet, floorY: C.y, drop: 0, lean, side: -C.roll * 0.6, twist: C.steer * 0.5 });
  }

  // Chase camera behind the car (mouse looks around; it swings back behind when you drive on), or the driver's
  // seat in first person.
  camera(dt) {
    const C = this.car, w = this.w, v = this.v, cam = v.camera, spec = C.spec;
    // Bumps and crashes shake the view, then settle.
    if (w.shakeT > 0) { w.shakeT -= dt; const a = 0.012 * w.shakeK * Math.max(0, w.shakeT); w.punch += (Math.random() - 0.5) * a; }
    w.punch *= Math.exp(-dt * 9); w.punchYaw *= Math.exp(-dt * 9);
    const dy = wrap(w.yaw - C.prevYaw); C.prevYaw = w.yaw;
    if (Math.abs(dy) > 1e-5) { C.lookOff = wrap(C.lookOff + dy); C.lookT = 0; } else C.lookT += dt;
    if (C.lookT > 1.2 && Math.abs(C.speed) > 1) C.lookOff *= Math.exp(-dt * 2.5);
    const fw = this.forward(C), behind = Math.atan2(-fw.x, -fw.z); // camera yaw that looks along the car
    if (C.camYaw === null) C.camYaw = behind;
    C.camYaw += wrap(behind - C.camYaw) * Math.min(1, dt * 4);
    const yaw = C.camYaw + C.lookOff;
    if (!w.thirdPerson) {
      // Bonnet view: just above the roofline at the top of the windscreen (inside, many models are only a shell).
      const eye = spec.animal && C.rig ? new THREE.Vector3(0, C.rig.seat.y + 0.72, C.rig.seat.z + 0.05).applyMatrix4(C.node.matrixWorld) // the rider's eyes, seated
        : spec.bike && C.rig ? new THREE.Vector3(0, C.rig.deck.y + (w.robot.eyeY || 1.62), C.rig.deck.z - 0.05).applyMatrix4(C.node.matrixWorld) // the rider's eyes
        : new THREE.Vector3(0, C.size.y + 0.1, C.spec.front * C.size.z * 0.08).applyMatrix4(C.node.matrixWorld);
      cam.position.copy(eye);
      cam.rotation.set(THREE.MathUtils.clamp(w.pitch + (w.punch || 0) - 0.06, -0.8, 0.6) + spec.front * C.pitch, yaw, 0, 'YXZ');
    } else {
      const pitch = THREE.MathUtils.clamp(w.pitch + (w.punch || 0), -0.9, 0.35);
      const target = new THREE.Vector3(C.p.x, C.y + (spec.animal ? C.size.y + 0.4 : spec.bike ? 1.55 : C.size.y + 0.1), C.p.z);
      const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
      let dist = spec.animal ? 5.4 : spec.bike ? 2.9 : 3.2 + C.size.z * 0.55;
      const hit = v.rayHit(target, dir.clone().negate(), dist + 0.3, { skipGlass: true });
      if (hit) dist = Math.max(1, hit.distance - 0.3);
      cam.position.copy(target).addScaledVector(dir, -dist);
      cam.lookAt(target);
    }
    cam.updateMatrixWorld();
    w.sound.listen(cam);
  }
}
