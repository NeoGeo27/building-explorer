// Doors, sliding doors and windows that open and close.
// Parts are found by name when a model loads (door, window, sliding, and the DOO / WD / SD style prefixes CAD
// programs give elements) and kept out of the part combining, so each stays movable. When the model is shown,
// each one is split into its separate pieces and read:
//   • a door's leaves are the tall thin panels that are not its frame (narrower than the frame, or standing at an
//     angle to it); handles, glass and panels on a leaf go with it;
//   • a leaf standing at an angle was modelled ajar: its hinge is the end nearest the frame;
//   • leaves side by side on different tracks, or glass in an aluminium frame, slide; others swing on hinges;
//   • a window's sash is what sits inside its outer frame; it tilts out from its top edge (an awning window);
//   • bifold doors (by name, or three or more equal panels side by side in one line) fold concertina-style: the
//     first panel turns on the jamb, the next folds back against it, and so on, every second joint running along
//     the head track, so the set stacks against the jamb (or half against each jamb for five panels or more).
// Click one to open or close it (in walk mode, right-click it or press E facing it). Each can be changed by hand in
// Scene › Doors & windows (swing, slide, tilt, off, and which way), saved with the model's settings.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DOOR_RE = /(^|[^a-z])(doors?|doorway|slider|sliding|french|bifold|stacker)([^a-z]|$)|^\s*(DOO|DR|SD|GD)\s*-\s*\d/i;
const WIN_RE = /(^|[^a-z])(windows?|casement|awning|sash)([^a-z]|$)|^\s*(WD|WIN|WN)\s*-\s*\d/i;
const FOLD_RE = /bi ?-?fold|folding|concertina|accordion|^\s*BF ?- ?\d/i;
const FOLD_MAX = THREE.MathUtils.degToRad(86); // a folded stack stands nearly square to the opening, never flat
const GLASS_RE = /glass|glaz|pane/i, METAL_RE = /alumin|metal|steel|chrome|brass|handle|knob|lever/i;
const UP = new THREE.Vector3(0, 1, 0);
const SPEED = 1.3; // full swings per second
// The open amount moves at a steady rate; what is shown is eased, so a door or window starts moving gently,
// speeds up and slows into the end, like a real one, instead of starting and stopping dead.
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
// The open amount that shows a given position (for leaves modelled ajar, so they first appear as modelled).
const unease = (y) => { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (ease(m) < y) lo = m; else hi = m; } return (lo + hi) / 2; };

// Name test for an element (a mesh named "<its group>_<material>" is judged by its group).
// Names as written in the file: loaders turn spaces into underscores ("DOO_-_034").
const plain = (n) => String(n || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
const CAD = /^([A-Z]{1,4}) ?- ?\d+/; // a CAD element tag such as "DOO - 034" or "WD - 23": the tag decides
function kindOf(o) {
  const n = plain(o.name), p = plain(o.parent?.name);
  if (o.isMesh && p && n.startsWith(p + ' ')) return null;
  const tag = n.match(CAD);
  if (tag) return /^(DOO|DR|SD|GD|DOOR)$/.test(tag[1]) ? 'door' : /^(WD|WIN|WN|WNDW)$/.test(tag[1]) ? 'window' : null;
  if (/(^|[^a-z])(wall|floor|roof|slab|ceiling|stair|rail)([^a-z]|$)/i.test(n)) return null;
  return DOOR_RE.test(n) ? 'door' : WIN_RE.test(n) ? 'window' : null;
}

// On a freshly loaded model (before parts are combined): mark doors and windows so they stay separate.
// Every mesh under the element is flagged so mergeStatic leaves the whole opening alone until setup() has
// read frames and sashes together; releaseStaticsForMerge() then clears the flag on everything that does not
// move, so a second merge can fold frames and fixed panes back into the building.
export function tagOpenings(root) {
  const found = [];
  root.traverse((o) => {
    if (o === root || o.userData.openingRoot !== undefined) return;
    for (let p = o.parent; p && p !== root; p = p.parent) if (p.userData.openingKind) return;
    const k = kindOf(o); if (!k) return;
    let verts = 0; o.traverse((m) => { if (m.isMesh && !m.isSkinnedMesh) verts += m.geometry?.attributes?.position?.count || 0; });
    if (!verts || verts > 60000) return;
    o.userData.openingKind = k;
    o.traverse((m) => { if (m.isMesh) m.userData.opening = true; });
    found.push(o);
  });
  return found;
}

// ---------- Pieces ----------
// Split a mesh into its connected pieces (by shared corner positions), with their shape in world space.
function pieces(mesh) {
  const g = mesh.geometry, P = g.attributes.position, I = g.index, n = P.count;
  const id = new Int32Array(n), map = new Map();
  for (let i = 0; i < n; i++) { const k = `${Math.round(P.getX(i) * 1e4)},${Math.round(P.getY(i) * 1e4)},${Math.round(P.getZ(i) * 1e4)}`; let v = map.get(k); if (v === undefined) { v = map.size; map.set(k, v); } id[i] = v; }
  const par = new Int32Array(map.size).map((_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const tri = I ? I.count / 3 : n / 3, at = (t, j) => (I ? I.getX(t * 3 + j) : t * 3 + j);
  for (let t = 0; t < tri; t++) { const a = find(id[at(t, 0)]); for (let j = 1; j < 3; j++) { const b = find(id[at(t, j)]); if (a !== b) par[b] = a; } }
  const groups = new Map();
  for (let t = 0; t < tri; t++) { const r = find(id[at(t, 0)]); let L = groups.get(r); if (!L) groups.set(r, (L = [])); L.push(t); }
  const M = mesh.matrixWorld, v = new THREE.Vector3();
  return [...groups.values()].map((tris) => {
    const pts = []; const used = new Set();
    for (const t of tris) for (let j = 0; j < 3; j++) { const i = at(t, j); if (!used.has(i)) { used.add(i); pts.push(v.fromBufferAttribute(P, i).applyMatrix4(M).clone()); } }
    return { mesh, tris, ...shape(pts), mat: (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material)?.name || '' };
  });
}
// Plan direction (principal axis on the ground), extents along it (w) and across it (t), height, centre.
function shape(pts) {
  let mx = 0, mz = 0, y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { mx += p.x; mz += p.z; y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  mx /= pts.length; mz /= pts.length;
  let xx = 0, zz = 0, xz = 0; for (const p of pts) { xx += (p.x - mx) ** 2; zz += (p.z - mz) ** 2; xz += (p.x - mx) * (p.z - mz); }
  const a = 0.5 * Math.atan2(2 * xz, xx - zz), u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), nrm = new THREE.Vector3(-u.z, 0, u.x);
  let s0 = Infinity, s1 = -Infinity, d0 = Infinity, d1 = -Infinity;
  for (const p of pts) { const s = p.x * u.x + p.z * u.z, d = p.x * nrm.x + p.z * nrm.z; s0 = Math.min(s0, s); s1 = Math.max(s1, s); d0 = Math.min(d0, d); d1 = Math.max(d1, d); }
  return { a, u, nrm, s0, s1, d0, d1, y0, y1, w: s1 - s0, t: d1 - d0, h: y1 - y0, c: new THREE.Vector3(mx, (y0 + y1) / 2, mz), pts };
}
const angDiff = (a, b) => { let d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };
// Coordinates of a point in a piece's frame.
const sOf = (q, p) => p.x * q.u.x + p.z * q.u.z, dOf = (q, p) => p.x * q.nrm.x + p.z * q.nrm.z;

// A new mesh holding some triangles of a piece's mesh, in the same place.
function cut(mesh, tris) {
  const g = mesh.geometry, I = g.index, remap = new Map(), idx = [];
  for (const t of tris) for (let j = 0; j < 3; j++) { const i = I ? I.getX(t * 3 + j) : t * 3 + j; let k = remap.get(i); if (k === undefined) { k = remap.size; remap.set(i, k); } idx.push(k); }
  const out = new THREE.BufferGeometry(), src = [...remap.keys()];
  for (const [name, A] of Object.entries(g.attributes)) {
    const arr = new A.array.constructor(src.length * A.itemSize);
    src.forEach((i, k) => { for (let c = 0; c < A.itemSize; c++) arr[k * A.itemSize + c] = A.array[i * A.itemSize + c]; });
    out.setAttribute(name, new THREE.BufferAttribute(arr, A.itemSize, A.normalized));
  }
  out.setIndex(idx);
  out.computeBoundingBox(); out.computeBoundingSphere();
  if (out.computeBoundsTree) try { out.computeBoundsTree(); } catch { /* plain picking still works */ }
  const m = new THREE.Mesh(out, mesh.material);
  m.name = mesh.name; m.castShadow = mesh.castShadow; m.receiveShadow = mesh.receiveShadow; m.userData = { ...mesh.userData };
  m.matrixAutoUpdate = true; mesh.matrixWorld.decompose(m.position, m.quaternion, m.scale);
  return m;
}

export class Openings extends EventTarget {
  constructor(viewer) {
    super();
    this.v = viewer; this.list = []; this.moving = new Set();
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
  }
  get S() { const S = this.v.S; if (!S.openings || typeof S.openings !== 'object') S.openings = {}; const O = S.openings; if (O.on === undefined) O.on = true; if (O.windows === undefined || O.v !== 2) { O.windows = true; O.v = 2; } /* windows on: only their sashes move */ if (!O.edit) O.edit = {}; return O; }
  keyOf(node) { const m = this.v.model, p = node.getWorldPosition(new THREE.Vector3()); const l = m ? m.worldToLocal(p) : p; return `${node.name}@${l.x.toFixed(1)},${l.z.toFixed(1)}`; }

  // ---------- Rigging ----------
  // Called once the model is in place: read every tagged door and window.
  setup() {
    this.list = []; this.moving.clear(); this.statics = []; this.frozen = false;
    const m = this.v.model; if (!m) return;
    m.updateMatrixWorld(true);
    const nodes = []; m.traverse((o) => { if (o.userData.openingKind) nodes.push(o); });
    const centre = this.v.bounds?.getCenter(new THREE.Vector3()) || new THREE.Vector3();
    for (const node of nodes) {
      try {
        const rec = { node, kind: node.userData.openingKind, key: this.keyOf(node), name: plain(node.name), leaves: [], t: 0, target: 0 };
        rec.auto = this.read(rec, centre);
        this.list.push(rec);
        this.apply(rec, true);
      } catch (e) { console.warn('Door or window not readable', node.name, e); }
    }
    this.packStatic();
    this.dispatchEvent(new Event('change'));
  }

  // After setup: frames, trims and fixed panes drop their mergeStatic opt-out so a second combine can fold them
  // into the building. Moving leaves (on __opening pivots) stay separate. Clicking a sash still finds its door;
  // clicking a frame that has already been absorbed into the body does not.
  releaseStaticsForMerge() {
    this.unpackStatic();
    const movers = new Set();
    for (const rec of this.list) {
      for (const L of rec.leaves || []) L.pivot?.traverse((o) => { if (o.isMesh) movers.add(o); });
    }
    for (const rec of this.list) {
      const kept = [];
      for (const P of rec.packed || []) {
        if (P.parent?.name === '__opening') { kept.push(P); continue; }
        P.mesh.removeFromParent();
        try { P.mesh.geometry.disposeBoundsTree?.(); } catch { /* plain geometry */ }
        P.mesh.geometry.dispose();
        for (const mesh of P.list) { if (!mesh.parent) P.parent.add(mesh); }
      }
      rec.packed = kept;
      rec.node.traverse((o) => {
        if (!o.isMesh || movers.has(o) || o.userData.openingHidden) return;
        for (let p = o.parent; p; p = p.parent) if (p.name === '__opening') return;
        delete o.userData.opening;
        if (o.userData.openingOf) delete o.userData.openingOf;
      });
    }
    this.frozen = true;
  }
  // The pieces of an element, split once and kept (so re-reading after a change of type needs no new split).
  partsOf(rec) {
    if (rec.parts) return rec.parts;
    const meshes = []; rec.node.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh) meshes.push(o); });
    if (rec.node.isMesh) meshes.length = 0, meshes.push(rec.node);
    rec.parts = meshes.flatMap((mesh) => pieces(mesh));
    return rec.parts;
  }
  // Work out how it moves: { type, leaves: [{ parts, hinge, axis, sign, start, max, shift }] } in world space.
  read(rec, centre) {
    const P = this.partsOf(rec);
    if (!P.length) return { type: 'off', leaves: [] };
    return rec.kind === 'door' ? this.readDoor(P, rec.name) : this.readWindow(P);
  }
  readDoor(P, name = '') {
    const slabs = P.filter((q) => q.h > 1.2 && q.w > 0.25 && q.t < 0.13);
    if (!slabs.length) return { type: 'off', leaves: [] };
    const frame = slabs.reduce((a, b) => (b.w > a.w ? b : a));
    const W = frame.w;
    const fold = this.foldPanels(slabs, frame, name);
    if (fold) return this.foldLeaves(this.withParts(fold.panels, P, slabs, 0.04), fold.frame);
    const ajar = this.foldAjar(slabs, frame);
    if (ajar) return ajar(this.withParts(ajar.panels, P, slabs, 0.04));
    let leaves = slabs.filter((q) => q !== frame && (angDiff(q.a, frame.a) > 0.14 || q.w < 0.62 * W));
    if (!leaves.length && slabs.length === 1) leaves = [frame]; // a bare leaf with no frame
    leaves = leaves.filter((q) => q.w >= 0.42 || leaves.length === 1); // folding doors stay as they are
    if (!leaves.length) return { type: 'off', leaves: [] };
    const sets = this.withParts(leaves, P, slabs);
    const mats = P.map((p) => p.mat).join(' ');
    const tracks = sets.length > 1 && sets.every((L) => angDiff(L.q.a, frame.a) < 0.14) && Math.max(...sets.map((L) => dOf(frame, L.q.c))) - Math.min(...sets.map((L) => dOf(frame, L.q.c))) > 0.015;
    const slide = tracks || (GLASS_RE.test(mats) && /alumin/i.test(mats) && sets.every((L) => angDiff(L.q.a, frame.a) < 0.14)) || /slid|stacker/i.test(plain(name));
    return slide ? this.slideLeaves(sets, frame) : { type: 'swing', leaves: sets.map((L) => this.swingLeaf(L, frame)) };
  }
  // Everything else on a leaf (handles, glass, panels) goes with it: [{ q, parts }].
  withParts(leaves, P, slabs, tol = 0.02) {
    const ytol = tol > 0.02 ? 0.1 : 0.02; // a folding panel's own rails sit just above and below its glass
    const sets = leaves.map((q) => ({ q, parts: [q] }));
    // Each to the leaf it sits on; if it could be on two (a stile between neighbouring panels), the nearer.
    for (const p of P) {
      if (slabs.includes(p) || leaves.includes(p)) continue;
      let best = null, bd = Infinity;
      for (const L of sets) {
        const s = sOf(L.q, p.c), d = dOf(L.q, p.c);
        if (s > L.q.s0 - tol && s < L.q.s1 + tol && d > L.q.d0 - 0.09 && d < L.q.d1 + 0.09 && p.c.y > L.q.y0 - ytol && p.c.y < L.q.y1 + ytol && p.w < L.q.w + 0.05) {
          const dist = Math.abs(s - (L.q.s0 + L.q.s1) / 2); if (dist < bd) { bd = dist; best = L; }
        }
      }
      if (best) best.parts.push(p);
    }
    return sets;
  }
  // Bifold panels: tall panels of much the same width, side by side in one line on one track (not overlapping, as
  // sliding panels do). Two or more when the name says it folds; three or more by shape alone. Null if not.
  foldPanels(slabs, frame, name = '', force = false) {
    const named = FOLD_RE.test(plain(name)) || FOLD_RE.test(name);
    if (!force && /slid|stacker/i.test(plain(name))) return null;
    // The frame is only a frame if it is clearly wider than the panels; a set of bare panels has none.
    const inLine = slabs.filter((q) => angDiff(q.a, frame.a) < 0.14);
    let panels = inLine.filter((q) => q !== frame && q.w < 0.62 * frame.w);
    if (panels.length < 2) panels = inLine;
    if (panels.length < 2) return null;
    const ws = panels.map((q) => q.w).sort((a, b) => a - b), med = ws[ws.length >> 1];
    panels = panels.filter((q) => q.w > med * 0.8 && q.w < med * 1.25 && q.w > 0.2 && q.w < 1.25);
    if (panels.length < (named || force ? 2 : 3)) return null;
    const ds = panels.map((q) => dOf(frame, q.c));
    if (!force && Math.max(...ds) - Math.min(...ds) > 0.015) return null; // on different tracks: they slide
    // Side by side along the opening, edges meeting (small gaps allowed), not overlapping.
    const sorted = panels.slice().sort((a, b) => sOf(frame, a.c) - sOf(frame, b.c));
    for (let i = 1; i < sorted.length; i++) {
      const gap = (sOf(frame, sorted[i].c) - sorted[i].w / 2) - (sOf(frame, sorted[i - 1].c) + sorted[i - 1].w / 2);
      if (gap < -0.03 || gap > 0.15) return force ? { panels: sorted, frame } : null;
    }
    // Shape alone: only when they fill the opening (a row of separate doors would not).
    if (!named && !force && panels.length < 3) return null;
    return { panels: sorted, frame };
  }
  // A bifold modelled partly open (as plans often show them): narrow panels of one width joined end to end in a
  // zigzag, each turned the same angle from the opening's line, one way and the other. Each chain is a stack; its
  // end at the frame's end is the jamb. Returns a function that, given the panels with their parts, makes the
  // leaves (null if this is not one).
  foldAjar(slabs, frame) {
    const W = frame.w;
    let panels = slabs.filter((q) => q !== frame && q.w < 0.62 * W && q.w > 0.2 && q.w < 1.25 && q.h > 1.2);
    if (panels.length < 2) return null;
    const ws = panels.map((q) => q.w).sort((a, b) => a - b), med = ws[ws.length >> 1];
    panels = panels.filter((q) => q.w > med * 0.88 && q.w < med * 1.12);
    if (panels.length < 2) return null;
    // Ends of each panel on its centre line (plan).
    const mid = (q) => (q.d0 + q.d1) / 2;
    const endsOf = (q) => [-1, 1].map((k) => { const sv = k < 0 ? q.s0 : q.s1, m = mid(q); return new THREE.Vector3(q.u.x * sv + q.nrm.x * m, 0, q.u.z * sv + q.nrm.z * m); });
    const E = new Map(panels.map((q) => [q, endsOf(q)]));
    const near = (a, b) => { let best = null; for (const i of [0, 1]) for (const j of [0, 1]) { const d = E.get(a)[i].distanceTo(E.get(b)[j]); if (d < 0.07 && (!best || d < best.d)) best = { d, i, j }; } return best; };
    // Join panels into chains through their touching ends.
    const links = new Map(panels.map((q) => [q, []]));
    for (let i = 0; i < panels.length; i++) for (let j = i + 1; j < panels.length; j++) { const n = near(panels[i], panels[j]); if (n) { links.get(panels[i]).push(panels[j]); links.get(panels[j]).push(panels[i]); } }
    if ([...links.values()].some((l) => l.length > 2)) return null;
    const seen = new Set(), chains = [];
    for (const q of panels) {
      if (seen.has(q) || links.get(q).length === 2) continue; // start from a chain end
      const chain = [q]; seen.add(q);
      for (let cur = q; ;) { const nx = links.get(cur).find((o) => !seen.has(o)); if (!nx) break; chain.push(nx); seen.add(nx); cur = nx; }
      if (chain.length >= 2) chains.push(chain);
    }
    if (!chains.length || chains.reduce((n, c) => n + c.length, 0) !== panels.length) return null;
    // Every panel turned by much the same angle from the opening, clearly (not in line: that is the other case).
    const devs = panels.map((q) => angDiff(q.a, frame.a));
    const th0 = devs.reduce((a, b) => a + b, 0) / devs.length;
    if (th0 < 0.14 || th0 > 1.45 || devs.some((d) => Math.abs(d - th0) > 0.12)) return null;
    const fs = (frame.s0 + frame.s1) / 2;
    const plan = chains.map((chain) => {
      // Order the chain's joints: J0 at the jamb (the free end further from the frame's middle), then each shared end.
      const pts = [];
      const first = chain[0], second = chain[1], j01 = near(first, second);
      const free0 = E.get(first)[1 - j01.i];
      const lastP = chain[chain.length - 1], prevP = chain[chain.length - 2], jl = near(prevP, lastP), freeN = E.get(lastP)[1 - jl.j];
      let order = chain;
      if (Math.abs(sOf(frame, freeN) - fs) > Math.abs(sOf(frame, free0) - fs)) order = chain.slice().reverse();
      const a0 = order[0], a1 = order[1], ja = near(a0, a1);
      pts.push(E.get(a0)[1 - ja.i]);
      for (let k = 0; k < order.length - 1; k++) { const n = near(order[k], order[k + 1]); pts.push(E.get(order[k])[n.i].clone().add(E.get(order[k + 1])[n.j]).multiplyScalar(0.5)); }
      const J0 = pts[0], dir = frame.u.clone().multiplyScalar(Math.sign(fs - sOf(frame, J0)) || 1);
      // The side they fold to: where the first hinge between panels stands out from the opening's line.
      const side = Math.sign(dOf(frame, pts[1]) - dOf(frame, J0)) || 1;
      return { order, pts, dir, nrm: frame.nrm.clone().multiplyScalar(side) };
    });
    const make = (sets) => {
      const byQ = new Map(sets.map((L) => [L.q, L]));
      const leaves = [];
      plan.forEach((c, gi) => c.order.forEach((q, k) => {
        const y0 = q.y0;
        leaves.push({ parts: byQ.get(q).parts, hinge: c.pts[k].clone().setY(y0), axis: UP.clone(), fold: { stack: gi, k, len: q.w, u: c.dir.clone(), n: c.nrm.clone(), th0 }, max: FOLD_MAX });
      }));
      return { type: 'fold', leaves };
    };
    make.panels = panels;
    return make;
  }
  // The folding sets: each stack runs from its jamb; `stack` is 'start', 'end', 'both' or undefined (auto: both
  // jambs for five panels or more, else the nearer end).
  foldLeaves(sets, frame, stack) {
    const u = frame.u, sC = (L) => sOf(frame, L.q.c);
    sets = sets.slice().sort((a, b) => sC(a) - sC(b));
    const n = sets.length, mode = stack || (n >= 5 ? 'both' : 'start');
    const groups = mode === 'both' ? [sets.slice(0, n >> 1), sets.slice(n >> 1).reverse()] : mode === 'end' ? [sets.slice().reverse()] : [sets];
    const leaves = [];
    groups.forEach((list, gi) => {
      if (!list.length) return;
      const fromStart = list[0] === sets[0] && (mode !== 'end');
      const dir = fromStart ? u.clone() : u.clone().negate();
      const edge = (L) => (fromStart ? L.q.s0 : L.q.s1); // the panel's edge towards the jamb
      const q0 = list[0].q, mid = (q0.d0 + q0.d1) / 2;
      const at = (sv) => new THREE.Vector3(u.x * sv + frame.nrm.x * mid, q0.y0, u.z * sv + frame.nrm.z * mid);
      // Fold into the side with room, like a hinged door.
      const side = this.freeSide(at(edge(list[0])).setY(q0.y0 + 1), dir, frame.nrm, q0.w * 2);
      list.forEach((L, k) => {
        const next = list[k + 1];
        const len = next ? Math.abs(edge(next) - edge(L)) : L.q.w; // hinge to hinge, gaps included
        leaves.push({ parts: L.parts, hinge: at(edge(L)), axis: UP.clone(), fold: { stack: gi, k, len, u: dir.clone(), n: frame.nrm.clone().multiplyScalar(side) }, max: FOLD_MAX });
      });
    });
    return { type: 'fold', leaves };
  }
  // A hinged leaf: hinge at the end nearest the frame (modelled ajar) or the outer end of the opening (closed).
  swingLeaf(L, frame) {
    const q = L.q, mid = (q.d0 + q.d1) / 2;
    const end = (s) => new THREE.Vector3(q.u.x * s + q.nrm.x * mid, q.y0, q.u.z * s + q.nrm.z * mid);
    const E0 = end(q.s0), E1 = end(q.s1);
    const df = (frame.d0 + frame.d1) / 2;
    const ajar = q !== frame && angDiff(q.a, frame.a) > 0.14;
    let hinge, latch;
    if (ajar) {
      const off0 = Math.abs(dOf(frame, E0) - df), off1 = Math.abs(dOf(frame, E1) - df);
      [hinge, latch] = off0 < off1 ? [E0, E1] : [E1, E0];
    } else {
      // Closed: the hinge is on the side away from a handle, or at the frame's nearer end.
      const knob = L.parts.find((p) => p !== q && METAL_RE.test(p.mat) && p.h < 0.4);
      if (knob) { const ks = sOf(q, knob.c); [hinge, latch] = Math.abs(ks - q.s0) > Math.abs(ks - q.s1) ? [E0, E1] : [E1, E0]; }
      else { const fs = (frame.s0 + frame.s1) / 2, s0 = sOf(frame, E0), s1 = sOf(frame, E1); [hinge, latch] = Math.abs(s0 - fs) > Math.abs(s1 - fs) ? [E0, E1] : [E1, E0]; }
    }
    const arm = latch.clone().sub(hinge).setY(0), width = arm.length();
    // Which way turning (about up) swings it away from the frame line, and how far it already is.
    const fn = frame.nrm, side0 = Math.sign(arm.dot(fn)) || 0;
    let start = 0, side = side0;
    if (ajar) start = Math.asin(THREE.MathUtils.clamp(Math.abs(arm.dot(fn)) / width, 0, 1));
    else side = this.freeSide(hinge.clone().setY(q.y0 + 1), arm.clone().normalize(), fn, width) ;
    // sign: +1 if a small turn about +Y moves the latch towards `side`.
    const turned = arm.clone().applyAxisAngle(UP, 0.05);
    const sign = Math.sign((turned.dot(fn) - arm.dot(fn)) * side) || 1;
    // The closed pose has the arm along the frame; if the modelled arm points away from it, start is negative.
    return { parts: L.parts, hinge, axis: UP.clone(), sign, start: ajar ? start : 0, max: THREE.MathUtils.degToRad(90), side, width };
  }
  // The side of a closed leaf with room to swing into (the one a ray reaches further on).
  freeSide(from, along, n, width) {
    const probe = (sgn) => {
      let best = Infinity;
      for (const k of [0.35, 0.7]) {
        const o = from.clone().addScaledVector(along, width * k);
        const h = this.v.rayHit(o.clone().addScaledVector(n, sgn * 0.08), n.clone().multiplyScalar(sgn), width * 0.95, { skipGlass: false });
        best = Math.min(best, h ? h.distance : Infinity);
      }
      return best;
    };
    return probe(1) >= probe(-1) ? 1 : -1;
  }
  // Sliding leaves: the one nearest an end of the frame stays; the others slide over it.
  slideLeaves(sets, frame) {
    const sCtr = (L) => sOf(frame, L.q.c);
    const ends = [frame.s0, frame.s1];
    const fixed = sets.reduce((a, b) => (Math.min(...ends.map((e) => Math.abs(sCtr(b) - e))) < Math.min(...ends.map((e) => Math.abs(sCtr(a) - e))) ? b : a));
    if (sets.length === 1) {
      // A single slider: across the rest of the frame, towards the farther end.
      const L = sets[0], c = sCtr(L), far = Math.abs(c - frame.s0) > Math.abs(c - frame.s1) ? frame.s0 : frame.s1;
      const dist = Math.max(0, Math.min(L.q.w * 0.95, Math.abs(far - c) - L.q.w / 2));
      return { type: 'slide', leaves: [{ parts: L.parts, shift: frame.u.clone().multiplyScalar(Math.sign(far - c) * (dist || L.q.w * 0.9)) }] };
    }
    return { type: 'slide', leaves: sets.filter((L) => L !== fixed).map((L) => ({ parts: L.parts, shift: frame.u.clone().multiplyScalar(sCtr(fixed) - sCtr(L)) })) };
  }
  // A window: each sash is a frame piece set inside a larger one (the window's fixed frame) with glass in it. Only
  // sashes move, each tilting out from its top edge (an awning window); the frame, trims and fixed panes stay.
  readWindow(P) {
    const solid = P.filter((p) => !GLASS_RE.test(p.mat) && p.w > 0.12 && p.h > 0.12);
    const glass = P.filter((p) => GLASS_RE.test(p.mat));
    const box = (o, p) => ({ s0: sOf(o, p.c) - p.w / 2, s1: sOf(o, p.c) + p.w / 2 });
    // p lies inside o by at least m on all four sides (in o's plane).
    const inside = (o, p, m) => { const b = box(o, p); return angDiff(p.a, o.a) < 0.14 && b.s0 > o.s0 + m && b.s1 < o.s1 - m && p.y0 > o.y0 + m && p.y1 < o.y1 - m; };
    // p lies within o (edges may touch).
    const within = (o, p, m = 0.012) => { const b = box(o, p); return b.s0 > o.s0 - m && b.s1 < o.s1 + m && p.y0 > o.y0 - m && p.y1 < o.y1 + m; };
    // A sash sits inside a larger piece, holds glass, and is not one of a matching pair (a frame and its lining
    // are the same size; a sash is set in from both).
    const twin = (p) => solid.some((o) => o !== p && Math.abs(o.w - p.w) < 0.012 && Math.abs(o.h - p.h) < 0.012 && Math.abs(sOf(p, o.c) - sOf(p, p.c)) < 0.012);
    let sashes = solid.filter((p) => !twin(p) && solid.some((o) => o !== p && o.w * o.h > p.w * p.h && inside(o, p, 0.02)) && glass.some((g) => within(p, g)));
    sashes = sashes.filter((p) => !sashes.some((o) => o !== p && inside(p, o, 0.005))); // innermost only
    if (!sashes.length) return { type: 'off', leaves: [] }; // all fixed panes
    const leaves = sashes.map((sash) => {
      const parts = [sash, ...glass.filter((g) => within(sash, g))];
      const all = shape(parts.flatMap((p) => p.pts));
      const out = this.outside(all) ;
      // The hinge runs along the top of the sash, on its outer face.
      const face = out > 0 ? all.d1 : all.d0;
      const hinge = new THREE.Vector3(all.u.x * all.s0 + all.nrm.x * face, all.y1, all.u.z * all.s0 + all.nrm.z * face);
      // sign: a small turn about the sash's width moves its bottom edge outwards.
      const turned = new THREE.Vector3(0, -all.h, 0).applyAxisAngle(all.u, 0.05);
      const sign = Math.sign(turned.dot(all.nrm) * out) || 1;
      return { parts, hinge, axis: all.u.clone(), sign, start: 0, max: THREE.MathUtils.degToRad(35), side: out };
    });
    return { type: 'awning', leaves };
  }
  // Which side of a wall opening is outdoors (+1 along its normal, or -1): the side with more open space.
  outside(q) {
    const reach = (sgn) => {
      let far = 0;
      for (const dy of [0.2, 0.5, 0.8]) {
        const o = q.c.clone().setY(q.y0 + q.h * dy).addScaledVector(q.nrm, sgn * (q.t / 2 + 0.25));
        const dirs = [q.nrm.clone().multiplyScalar(sgn), q.nrm.clone().multiplyScalar(sgn).add(new THREE.Vector3(0, 0.6, 0)).normalize()];
        for (const d of dirs) { const h = this.v.rayHit(o, d, 40, { skipGlass: true }); far += h ? h.distance : 40; }
      }
      return far;
    };
    return reach(1) >= reach(-1) ? 1 : -1;
  }


  // ---------- Building the moving parts ----------
  // Settings for one element: its own choice if made in Scene › Doors & windows, else what was read.
  wanted(rec) {
    const O = this.S, e = O.edit[rec.key] || {};
    if (!O.on) return 'off';
    if (e.type) return e.type;
    if (rec.kind === 'window' && !O.windows) return 'off';
    return rec.auto.type;
  }
  // Put the element's pieces on pivots for its type (or back as they were for 'off').
  apply(rec, first = false) {
    const type = this.wanted(rec), e = this.S.edit[rec.key] || {};
    if (!first && rec.type === type && rec.flip === !!e.flip && rec.stack === e.stack) return;
    if (!this.batch && !this.frozen && this.statics?.length) { this.unpackStatic(); this.applyOne(rec, type, e); this.packStatic(); return; }
    this.applyOne(rec, type, e);
  }
  applyOne(rec, type, e) {
    this.unrig(rec);
    rec.type = type; rec.flip = !!e.flip; rec.stack = e.stack;
    if (type === 'off') { if (rec.split) this.pack(rec); return; }
    let how = rec.auto;
    if (type === 'fold' && how.type === 'fold' && e.stack) {
      const P = this.partsOf(rec), slabs = P.filter((q) => q.h > 1.2 && q.w > 0.2 && q.t < 0.13);
      const frame = slabs.reduce((a, b) => (b.w > a.w ? b : a));
      const f = this.foldPanels(slabs, frame, rec.name, true);
      if (f) how = this.foldLeaves(this.withParts(f.panels, P, slabs, 0.04), f.frame, e.stack);
    }
    if (type !== how.type) {
      // A type chosen by hand: read it that way.
      const centre = this.v.bounds?.getCenter(new THREE.Vector3()) || new THREE.Vector3();
      if (type === 'awning') {
        how = this.readWindow(this.partsOf(rec));
        if (!how.leaves.length) { // no sash found: the whole element tilts
          const P = this.partsOf(rec), all = shape(P.flatMap((p) => p.pts)), out = this.outside(all), face = out > 0 ? all.d1 : all.d0;
          const turned = new THREE.Vector3(0, -all.h, 0).applyAxisAngle(all.u, 0.05);
          how = { type, leaves: [{ parts: P, hinge: new THREE.Vector3(all.u.x * all.s0 + all.nrm.x * face, all.y1, all.u.z * all.s0 + all.nrm.z * face), axis: all.u.clone(), sign: Math.sign(turned.dot(all.nrm) * out) || 1, start: 0, max: THREE.MathUtils.degToRad(35) }] };
        }
      }
      else if (type === 'fold') {
        const P = this.partsOf(rec);
        const slabs = P.filter((q) => q.h > 1.2 && q.w > 0.2 && q.t < 0.13);
        const frame = slabs.length ? slabs.reduce((a, b) => (b.w > a.w ? b : a)) : shape(P.flatMap((p) => p.pts));
        const f = this.foldPanels(slabs, frame, rec.name, true);
        how = f ? this.foldLeaves(this.withParts(f.panels, P, slabs, 0.04), f.frame, e.stack) : { type: 'off', leaves: [] };
      }
      else if (type === 'swing' || type === 'slide') {
        const P = this.partsOf(rec);
        const r = rec.kind === 'door' ? this.readDoor(P, rec.name) : null;
        const sets = r?.leaves?.length ? r.leaves.map((L) => ({ q: shape(L.parts.flatMap((p) => p.pts)), parts: L.parts })) : [{ q: shape(P.flatMap((p) => p.pts)), parts: P }];
        const frame = shape(P.flatMap((p) => p.pts));
        sets.forEach((L) => { L.q.a = frame.a; }); // treated as closed, in line with the whole
        how = type === 'swing' ? { type, leaves: sets.map((L) => this.swingLeaf(L, sets.length === 1 ? L.q : frame)) } : this.slideLeaves(sets, frame);
      }
    }
    // Split meshes once into a mesh per piece, so pieces of one mesh can go to different leaves.
    this.split(rec);
    const node = rec.node; node.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
    rec.leaves = how.leaves.map((L) => {
      const pivot = new THREE.Object3D(); pivot.name = '__opening';
      const at = L.hinge || L.parts[0].c;
      pivot.position.copy(at).applyMatrix4(inv); node.add(pivot); pivot.updateMatrixWorld(true);
      for (const p of L.parts) if (p.piece) pivot.attach(p.piece);
      const leaf = { pivot, base: pivot.position.clone(), type, sign: (L.sign || 1) * (rec.flip && type !== 'slide' ? -1 : 1), start: L.start || 0, max: L.max || 0 };
      if (L.fold) {
        // A bifold panel: its stack, its place in it, and the stack's directions in the element's own units.
        const sc = node.matrixWorld.getMaxScaleOnAxis();
        leaf.fold = { stack: L.fold.stack, k: L.fold.k, len: L.fold.len / sc, uL: L.fold.u.clone().transformDirection(inv).normalize(), nL: L.fold.n.clone().transformDirection(inv).normalize().multiplyScalar(rec.flip ? -1 : 1) };
        leaf.axisL = L.axis.clone().transformDirection(inv).normalize();
        // Which way a turn about the axis moves the panel's far edge towards the fold side.
        leaf.fold.turn = Math.sign(new THREE.Vector3().crossVectors(leaf.axisL, leaf.fold.uL).dot(leaf.fold.nL)) || 1;
        // A set modelled partly folded: the turn each panel already has, from closed (on the side it was modelled).
        const turn0 = rec.flip ? -leaf.fold.turn : leaf.fold.turn, sk = L.fold.k % 2 === 0 ? 1 : -1;
        leaf.fold.th0 = L.fold.th0 || 0; leaf.fold.phi = turn0 * sk * leaf.fold.th0;
      } else if (type === 'slide') {
        // A slide in the element's own units (the model may be scaled to metres); flipped, the other way.
        leaf.shiftL = L.shift.clone().transformDirection(inv).multiplyScalar(L.shift.length() / node.matrixWorld.getMaxScaleOnAxis());
        if (rec.flip) leaf.shiftL.negate();
      } else {
        leaf.axisL = L.axis.clone().transformDirection(inv).normalize();
        // phi: the turn from closed to as modelled (a door modelled ajar). Opening turns `sign` ways from closed.
        leaf.phi = (L.sign || 1) * (L.start || 0);
      }
      return leaf;
    });
    // Where it is now: a door modelled ajar starts as modelled; anything else starts closed.
    const L0 = rec.leaves[0];
    rec.t = rec.target = type === 'swing' && L0?.phi && !rec.flip ? unease(L0.start / L0.max) : type === 'fold' && L0?.fold?.th0 && !rec.flip ? unease(L0.fold.th0 / FOLD_MAX) : 0;
    this.pose(rec);
    this.pack(rec);
  }
  // Pieces joined into one mesh per material: for each moving leaf, and for what stays put. A door split into a
  // dozen pieces would otherwise cost a dozen draw calls. unpack() gives the pieces back (to rig it another way).
  pack(rec) {
    this.unpack(rec);
    const groups = new Map();
    for (const p of this.partsOf(rec)) {
      const m = p.piece; if (!m?.parent || Array.isArray(m.material)) continue;
      const k = `${m.parent.uuid}|${m.material.uuid}|${m.castShadow ? 1 : 0}`;
      if (!groups.has(k)) groups.set(k, { parent: m.parent, list: [] });
      groups.get(k).list.push(m);
    }
    rec.packed = [];
    for (const { parent, list } of groups.values()) {
      if (list.length < 2) continue;
      parent.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
      const geos = list.map((m) => {
        m.updateMatrixWorld(true);
        const x = m.geometry.clone();
        for (const n of Object.keys(x.attributes)) if (!['position', 'normal', 'uv'].includes(n)) x.deleteAttribute(n);
        if (!x.attributes.normal) x.computeVertexNormals();
        if (!x.attributes.uv) x.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(x.attributes.position.count * 2), 2));
        x.morphAttributes = {}; x.clearGroups();
        const M = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
        x.applyMatrix4(M);
        if (M.determinant() < 0 && x.index) { const a = x.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } }
        return x;
      });
      const merged = mergeGeometries(geos, false); geos.forEach((x) => x.dispose());
      if (!merged) continue;
      if (merged.computeBoundsTree) try { merged.computeBoundsTree(); } catch { /* plain picking */ }
      const first = list[0], mesh = new THREE.Mesh(merged, first.material);
      mesh.name = first.name; mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow;
      mesh.userData = { ...first.userData, packed: true };
      parent.add(mesh);
      for (const m of list) m.removeFromParent();
      rec.packed.push({ mesh, list, parent });
    }
  }
  // Everything of every door and window that does not move (frames, trims, fixed panes) joined into one mesh per
  // material across the model: a few draw calls instead of hundreds. Which element a triangle came from is kept
  // (openingOwners), so clicking a frame still finds its door.
  packStatic() {
    if (this.frozen) return;
    this.unpackStatic();
    const m = this.v.model; if (!m) return;
    const groups = new Map();
    for (const rec of this.list) {
      const meshes = new Set();
      for (const p of this.partsOf(rec)) if (p.piece?.parent && p.piece.parent.name !== '__opening') meshes.add(p.piece);
      for (const P of rec.packed || []) if (P.mesh.parent && P.mesh.parent.name !== '__opening') { meshes.add(P.mesh); P.list.forEach((x) => meshes.delete(x)); }
      // Never split (type off): originals still carry the opening flag and would otherwise stay as one draw call each.
      if (!rec.split) {
        rec.node.traverse((o) => {
          if (o.isMesh && o.visible && !o.userData.openingHidden && !o.isSkinnedMesh) meshes.add(o);
        });
      }
      for (const x of meshes) {
        if (!x.parent || Array.isArray(x.material) || !x.visible) continue;
        const k = `${x.material.uuid}|${x.castShadow ? 1 : 0}${x.receiveShadow ? 1 : 0}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push({ x, rec });
      }
    }
    m.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(m.matrixWorld).invert();
    this.statics = [];
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const geos = [], ends = [], recs = []; let v = 0;
      for (const { x, rec } of list) {
        x.updateMatrixWorld(true);
        const g = x.geometry.clone();
        for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        g.morphAttributes = {}; g.clearGroups();
        const M = new THREE.Matrix4().multiplyMatrices(inv, x.matrixWorld); g.applyMatrix4(M);
        if (M.determinant() < 0 && g.index) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } }
        if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
        geos.push(g); v += g.attributes.position.count; ends.push(v); recs.push(rec);
      }
      const merged = mergeGeometries(geos, false); geos.forEach((g) => g.dispose());
      if (!merged) continue;
      if (merged.computeBoundsTree) try { merged.computeBoundsTree(); } catch { /* plain picking */ }
      const first = list[0].x, mesh = new THREE.Mesh(merged, first.material);
      mesh.name = first.material.name || 'Frames'; mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow;
      mesh.userData = { opening: true, openingOwners: { ends: Uint32Array.from(ends), recs } };
      m.add(mesh);
      const held = list.map(({ x }) => ({ x, parent: x.parent }));
      for (const { x } of held) x.removeFromParent();
      this.statics.push({ mesh, held });
    }
  }
  unpackStatic() {
    for (const S of this.statics || []) { S.mesh.removeFromParent(); S.mesh.geometry.disposeBoundsTree?.(); S.mesh.geometry.dispose(); for (const { x, parent } of S.held) parent.add(x); }
    this.statics = [];
  }
  unpack(rec) {
    for (const P of rec.packed || []) { P.mesh.removeFromParent(); P.mesh.geometry.disposeBoundsTree?.(); P.mesh.geometry.dispose(); for (const m of P.list) P.parent.add(m); }
    rec.packed = [];
  }
  split(rec) {
    if (rec.split) return;
    rec.split = true; rec.origMeshes = [];
    const byMesh = new Map(); for (const p of this.partsOf(rec)) { if (!byMesh.has(p.mesh)) byMesh.set(p.mesh, []); byMesh.get(p.mesh).push(p); }
    for (const [mesh, ps] of byMesh) {
      const holder = mesh.parent;
      for (const p of ps) { p.piece = cut(mesh, p.tris); p.piece.userData.openingOf = rec; p.piece.userData.home = holder; if (holder) { holder.add(p.piece); p.piece.matrixAutoUpdate = true; const w = new THREE.Matrix4().copy(mesh.matrixWorld); holder.updateMatrixWorld(true); w.premultiply(new THREE.Matrix4().copy(holder.matrixWorld).invert()); w.decompose(p.piece.position, p.piece.quaternion, p.piece.scale); } }
      mesh.visible = false; mesh.userData.openingHidden = true; mesh.raycast = () => {}; rec.origMeshes.push(mesh);
    }
  }
  // Back to as modelled (pieces stay split, off their pivots).
  unrig(rec) {
    this.unpack(rec);
    for (const L of rec.leaves || []) {
      L.pivot.position.copy(L.base); L.pivot.quaternion.identity(); L.pivot.updateMatrixWorld(true);
      for (const c of [...L.pivot.children]) { const back = c.userData.home || rec.node; back.attach(c); }
      L.pivot.removeFromParent();
    }
    rec.leaves = []; rec.t = rec.target = 0; this.moving.delete(rec);
  }
  // Leaf transforms for the current t (0 closed, 1 fully open), eased.
  pose(rec) {
    const e = ease(THREE.MathUtils.clamp(rec.t, 0, 1));
    if (rec.type === 'fold') {
      // One angle drives each stack: panel k points along u·cos θ + n·sin θ·(±1, alternating), and each hinge sits
      // where the panel before it ends, so every second joint stays on the line of the opening (the head track).
      const th = e * FOLD_MAX, J = new Map();
      for (const L of rec.leaves) {
        const f = L.fold, s = f.k % 2 === 0 ? 1 : -1;
        if (f.k === 0) J.set(f.stack, L.base.clone());
        const at = J.get(f.stack);
        L.pivot.position.copy(at);
        L.pivot.quaternion.setFromAxisAngle(L.axisL, f.turn * s * th - f.phi); // turned from as modelled
        at.addScaledVector(f.uL, Math.cos(th) * f.len).addScaledVector(f.nL, Math.sin(th) * s * f.len);
        L.pivot.updateMatrixWorld(true);
      }
      return;
    }
    for (const L of rec.leaves) {
      if (L.type === 'slide') L.pivot.position.copy(L.base).addScaledVector(L.shiftL, e);
      else L.pivot.quaternion.setFromAxisAngle(L.axisL, L.sign * e * L.max - L.phi); // turned from as modelled
      L.pivot.updateMatrixWorld(true);
    }
  }

  // ---------- Using them ----------
  // The door or window an object (or a hit, for the shared mesh of fixed frames) belongs to.
  of(x) {
    const obj = x?.object || x, own = obj?.userData?.openingOwners;
    if (own) { const a = x?.face?.a; if (a === undefined) return null; let lo = 0, hi = own.ends.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (own.ends[m] > a) hi = m; else lo = m + 1; } return own.recs[lo] || null; }
    for (let o = obj; o; o = o.parent) { if (o.userData.openingOf) return o.userData.openingOf; if (o.userData.openingKind) return this.list.find((r) => r.node === o) || null; } return null; }
  usable(rec) { return !!rec && rec.leaves.length > 0; }
  isOpen(rec) { return rec.target > 0.5; }
  toggle(rec, open = !this.isOpen(rec)) {
    if (!this.usable(rec)) return false;
    rec.target = open ? 1 : 0; this.moving.add(rec);
    this.v.setAnimating('openings', true); this.v.requestRender();
    this.dispatchEvent(new CustomEvent('toggle', { detail: { rec, open } }));
    return true;
  }
  all(open) { for (const r of this.list) if (this.usable(r)) this.toggle(r, open); }
  update(dt) {
    if (!this.moving.size) return;
    for (const r of [...this.moving]) {
      const step = dt * SPEED * (r.type === 'awning' ? 1.5 : r.type === 'fold' ? 0.7 : 1); // a whole folding set: a little slower
      r.t = r.target > r.t ? Math.min(r.target, r.t + step) : Math.max(r.target, r.t - step);
      this.pose(r);
      if (r.t === r.target) this.moving.delete(r);
    }
    this.v.shadowsDirty(!!this.moving.size); this.v.requestRender();
    if (!this.moving.size) { this.v.setAnimating('openings', false); this.dispatchEvent(new Event('settled')); }
  }
  // Re-apply settings (after a change in the pane).
  refresh() {
    if (this.frozen) {
      // Frames already live in the merged building; only re-rig moving leaves.
      this.batch = true; for (const r of this.list) this.apply(r); this.batch = false;
    } else {
      this.unpackStatic(); this.batch = true; for (const r of this.list) this.apply(r); this.batch = false; this.packStatic();
    }
    this.dispatchEvent(new Event('change')); this.v.shadowsDirty(); this.v.requestRender();
  }
  get counts() { const c = { door: 0, window: 0, doorOn: 0, windowOn: 0 }; for (const r of this.list) { c[r.kind]++; if (this.usable(r)) c[r.kind + 'On']++; } return c; }
}
