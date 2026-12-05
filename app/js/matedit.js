// Material editor: picking in the view, one live working copy per edited material (the original is kept for
// Reset), every PBR control, texture placement, box-mapped UVs, library finishes, sheen, subsurface
// scattering, and saving edits with the model.
import * as THREE from 'three';
import { generateFrom } from './autopbr.js';
import {
  PRESETS, presetById, applyPreset, toPhysical, boxUV, hasSet, readySet, getSwatch, setFastGlass, withRealGlass, realProps,
  patchEx, exOf, EX_DEF, applyUV, uvOf, UV_DEF, uvMetres, TEX_KEYS, shineFromImage,
} from './materials.js';
import { textureThumb, textureSharpness } from './textures.js';
import { h, section, slider, toggle, color, button, row, toast, fmt, segmented, select } from './ui.js';
import { SPREAD, surfaceFaces, faceMats, applyFaceMats, unshare, faceCentroid, faceNear } from './facesplit.js';
import { storeKey, lsGet, lsSet, IDB_NAME } from './storage.js';

const GROUPS = ['Masonry', 'Stone', 'Timber', 'Finishes', 'Metal', 'Glass', 'Water', 'Textile', 'Landscape'];
// What kind of material this is. The kind decides which controls are shown, so each stays short.
const KINDS = [['standard', 'Standard'], ['metal', 'Metal'], ['glass', 'Glass'], ['water', 'Water'], ['fabric', 'Fabric'], ['translucent', 'Translucent'], ['light', 'Light']];
const MYLIB = storeKey('materials');
const myLib = { get() { try { const raw = lsGet(MYLIB); return raw === null ? [] : JSON.parse(raw) || []; } catch (e) { return []; } }, set(v) { return lsSet(MYLIB, JSON.stringify(v)); } };
const SRGB_KEYS = new Set(['map', 'emissiveMap', 'sheenColorMap', 'specularColorMap']);
const hex = (c) => (c && c.isColor ? '#' + c.getHexString() : '#ffffff');
const arr = (x) => (Array.isArray(x) ? x : [x]);
const see = (m) => !!m && (m.transmission > 0 || (m.transparent && m.opacity < 0.95) || !!m.userData?.glass);
// Let the browser paint (e.g. a busy message) before a long synchronous step; never waits more than 120 ms.
const frame = () => new Promise((r) => { let done = false; const f = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(() => requestAnimationFrame(f)); setTimeout(f, 120); });
const log2 = Math.log2, pow2 = (v) => Math.pow(2, v);
const len = (v) => (v < 0.01 ? `${(v * 1000).toFixed(1)} mm` : v < 1 ? `${(v * 100).toFixed(1)} cm` : `${v.toFixed(2)} m`);
const kindOf = (m) => m.type.replace('Mesh', '').replace('Material', '');

// Uploaded texture images are kept in IndexedDB (localStorage is too small for images), keyed by model,
// material and slot, so edits that use them survive a reload.
const idb = {
  db: null,
  open() {
    if (!this.db) this.db = new Promise((res, rej) => {
      try {
        const r = indexedDB.open(IDB_NAME, 1);
        r.onupgradeneeded = () => r.result.createObjectStore('tex');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
    return this.db;
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => { const t = db.transaction('tex', mode); const q = fn(t.objectStore('tex')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); });
  },
  put(k, v) { return this.run('readwrite', (st) => st.put(v, k)); },
  get(k) { return this.run('readonly', (st) => st.get(k)); },
  del(k) { return this.run('readwrite', (st) => st.delete(k)).catch(() => {}); },
};

export class MaterialEditor {
  constructor(viewer, hooks) {
    this.v = viewer;
    this.hooks = hooks; // { refresh, persist, showPanel, setRenderMode }
    this.sel = null;
    this.orig = new WeakMap(); // working copy -> original material
    this.works = new Set(); // working copies currently in the model
    this.origGeo = new WeakMap(); // mesh -> geometry before box mapping
    this.boxed = new Set(); // meshes whose geometry was box-mapped
    this.boxCache = new Map(); // source geometry + scale -> box-mapped geometry (shared by instances)
    this.uvmCache = new WeakMap();
    this.secOpen = new Map();
    this.lastPick = null;
    this.texKey = null;
    this.splitOf = new Map();   // a split-off material -> the material it was carved out of
    this.spread = { mode: 'flat', angle: 15 };
    document.getElementById('file-tex').addEventListener('change', (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (f && this.texKey) this.loadTexture(this.texKey, f);
    });
  }

  // ---------- Model bookkeeping ----------
  materials() {
    const map = new Map();
    this.v.model?.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of arr(o.material)) { if (!m) continue; if (!map.has(m)) map.set(m, []); map.get(m).push(o); }
    });
    return map;
  }
  // Roughly how far apart this material's points sit, as the distance between neighbours on an even grid of
  // the same density. Area comes from the bounding boxes, which overstates it for anything hollow, so the
  // answer errs towards saying the mesh is coarser than it is - the safe direction for a warning.
  meshDensity(m) {
    let tris = 0, area = 0;
    for (const o of this.meshesOf(m)) {
      const g = o.geometry; if (!g?.attributes?.position) continue;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      g.computeBoundingBox?.();
      const b = g.boundingBox; if (!b) continue;
      const s = b.getSize(new THREE.Vector3()).multiply(o.getWorldScale(new THREE.Vector3()));
      area += 2 * (s.x * s.y + s.y * s.z + s.z * s.x);
    }
    if (!tris || !area) return null;
    const d = Math.sqrt(area / tris);
    return { coarse: d > 0.12, spacing: d >= 1 ? `${d.toFixed(1)} m` : `${Math.round(d * 1000)} mm` };
  }

  meshesOf(m) {
    const r = [];
    this.v.model?.traverse((o) => { if (o.isMesh && (Array.isArray(o.material) ? o.material.includes(m) : o.material === m)) r.push(o); });
    return r;
  }
  replace(a, b) {
    // Working copies take the place of the materials they were made from, so anything holding a reference to
    // the old one - the record of what a split was carved out of, among them - has to follow.
    if (this.splitOf.has(a)) { this.splitOf.set(b, this.splitOf.get(a)); this.splitOf.delete(a); }
    for (const [k, v] of this.splitOf) if (v === a) this.splitOf.set(k, b);
    this.v.model?.traverse((o) => {
      if (!o.isMesh) return;
      if (Array.isArray(o.material)) { if (o.material.includes(a)) o.material = o.material.map((m) => (m === a ? b : m)); }
      else if (o.material === a) o.material = b;
    });
  }
  // Stable identity for saving edits: material name plus its occurrence among materials with that name.
  assignKeys() {
    const count = {};
    for (const m of this.materials().keys()) {
      const n = m.name || 'material';
      count[n] = (count[n] || 0) + 1;
      m.userData.ek = `${n}#${count[n] - 1}`;
    }
  }
  // ---------- Splitting a surface off ----------
  // A model often arrives with one material across a whole building, because the modelling software was never
  // told to give each surface its own. Rather than send the user back to re-export, a click can carve the
  // surface under the cursor out of its mesh and hand it a material of its own. Only the index is re-ordered;
  // no vertex moves, so the split is exact and reversible.

  // Where a mesh sits in the model, as the child numbers leading down to it. Names repeat and are often
  // missing, so the path is what a saved split is found by when the model is loaded again.
  meshPath(o) {
    const p = [];
    for (let x = o; x && x !== this.v.model; x = x.parent) { if (!x.parent) return null; p.push(x.parent.children.indexOf(x)); }
    return p.reverse().join('.');
  }
  meshAt(path) {
    let o = this.v.model;
    for (const i of String(path).split('.')) { o = o && o.children && o.children[+i]; if (!o) return null; }
    return o && o.isMesh ? o : null;
  }
  splitTarget() {
    const L = this.lastPick, hit = L && L.hits && L.hits[L.i];
    return hit && hit.object && hit.object.isMesh && hit.faceIndex != null ? hit : null;
  }
  // Each split needs a name of its own: the saved edits are found by it, so two materials sharing one would
  // swap their looks between sessions. A name restored from a save is kept unless something already has it.
  splitName(base, want = null) {
    const used = new Set();
    this.v.model?.traverse((o) => { if (o.isMesh) for (const m of arr(o.material)) if (m) used.add(m.name); });
    if (want && !used.has(want)) return want;
    const stem = (base.name || 'Material').replace(/ \u00b7 surface \d+$/, '');
    for (let i = 2; ; i++) { const n = `${stem} \u00b7 surface ${i}`; if (!used.has(n)) return n; }
  }
  // Carve a set of triangles out of a mesh and give them a material of their own.
  carve(mesh, face, { mode = 'flat', angle = 15, name = null } = {}) {
    unshare(mesh, this.v.model);
    const geo = mesh.geometry;
    const found = surfaceFaces(geo, face, { mode, angle });
    if (!found) return null;
    const fm = faceMats(geo), mats = arr(mesh.material).slice();
    const base = mats[fm[face]];
    if (!base) return null;
    const nm = base.clone();
    nm.name = this.splitName(base, name);
    nm.userData = { ...base.userData, ek: undefined, customName: nm.name, autoNotes: null };
    // Uploaded pictures are kept in this browser under the material's own key. The split is a different
    // material, so its copies are written under its key too, or they would be lost on the next reload.
    nm.userData.custom = [...(base.userData.custom || [])];
    nm.userData.drop = [...(base.userData.drop || [])];
    const c = faceCentroid(geo, face);
    nm.userData.split = { path: this.meshPath(mesh), c: [+c.x.toFixed(5), +c.y.toFixed(5), +c.z.toFixed(5)], mode, angle };
    for (const f of found.faces) fm[f] = mats.length;
    mats.push(nm);
    applyFaceMats(mesh, fm, mats);
    this.splitOf.set(nm, base);
    this.syncState(nm, [mesh]);
    this.copyUploads(base, nm);
    return { mat: nm, faces: found.faces.size, total: fm.length, capped: found.capped };
  }
  // The uploaded textures of one material, copied to another's keys. Done quietly in the background: the
  // pictures are already on screen (both materials point at the same texture), this is only about the reload.
  async copyUploads(from, to) {
    const slots = to.userData.custom || [];
    if (!slots.length) return;
    this.assignKeys();
    for (const slot of slots) {
      try {
        const a = this.texKeyFor(from, slot), b = this.texKeyFor(to, slot);
        if (!a || !b || a === b) continue;
        const rec = await idb.get(a);
        if (rec) await idb.put(b, rec);
      } catch (e) { /* the picture simply will not come back after a reload */ }
    }
  }
  splitSurface(opts = {}) {
    const hit = this.splitTarget();
    if (!hit) { toast('Click the surface in the view first, then split it off.'); return null; }
    const mode = opts.mode || this.spread.mode, angle = opts.angle ?? this.spread.angle;
    const r = this.carve(hit.object, hit.faceIndex, { mode, angle });
    if (!r) { toast('That surface could not be split off.', 'error'); return null; }
    this.assignKeys();
    // The index has been re-ordered, so the triangle numbers from the last click are stale. Picking the same
    // spot again selects the new material and leaves a fresh triangle under the cursor, so the surface can be
    // narrowed a second time without clicking back and forth.
    const { x, y } = this.lastPick;
    this.lastPick = null;
    this.pickAt(x, y);
    if (this.sel !== r.mat) this.select(r.mat);
    this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    if (hit.object.isInstancedMesh) toast(`${r.mat.name} split off. This object is drawn as copies, so the new material shows on every copy of it.`);
    else if (r.capped) toast(`${r.mat.name}: this mesh is too large to follow a surface across, so one triangle was taken.`);
    else toast(`${r.mat.name} split off \u2014 ${r.faces} of ${r.total} triangles. Edit it and the rest of the object stays as it was.`);
    return r.mat;
  }
  // The material a split was carved out of. Normally that is simply what was recorded when it was cut, but
  // Enhance materials swaps every material in the model for an improved copy, so when the record has gone
  // stale the answer is the other material on the same mesh.
  splitParent(m) {
    if (!m) return null;
    const known = this.splitOf.get(m);
    if (known) return known;
    if (!m.userData?.split) return null;
    let found = null;
    this.v.model?.traverse((o) => {
      if (found || !o.isMesh || !Array.isArray(o.material) || !o.material.includes(m)) return;
      found = o.material.find((x) => x !== m && !x.userData?.split) || o.material.find((x) => x !== m) || null;
    });
    return found;
  }
  // Put a split-off surface back into the material it came from.
  mergeBack(m) {
    const base = this.splitParent(m);
    if (!base) { toast('This material was not split off anything.'); return; }
    let n = 0;
    this.v.model?.traverse((o) => {
      if (!o.isMesh || !Array.isArray(o.material) || !o.material.includes(m)) return;
      const mats = o.material.slice(), fm = faceMats(o.geometry);
      const mi = mats.indexOf(m), bi = mats.indexOf(base);
      if (bi < 0) mats[mi] = base;   // the parent has left this mesh: hand the triangles straight back to it
      else for (let f = 0; f < fm.length; f++) if (fm[f] === mi) fm[f] = bi;
      applyFaceMats(o, fm, mats); n++;
    });
    this.splitOf.delete(m);
    if (this.orig.has(m)) { this.works.delete(m); this.orig.delete(m); this.disposeWorking(m); }
    else for (const slot of m.userData.custom || []) { const k = this.texKeyFor(m, slot); if (k) idb.del(k); }
    this.assignKeys();
    this.lastPick = null;
    this.select(base);
    this.v.shadowsDirty(); this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    toast(n ? `Merged back into ${base.name || 'the original material'}.` : 'Nothing to merge back.');
  }
  // Splits travel with the model: each one is remembered as where it was cut, not as a list of triangles.
  splitRecords() {
    const out = [], seen = new Set();
    this.v.model?.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of arr(o.material)) {
        const sp = m && m.userData && m.userData.split;
        if (!sp || !sp.path || seen.has(m)) continue;
        seen.add(m);
        out.push({ ...sp, name: m.name || null });
      }
    });
    return out;
  }
  restoreSplits(list) {
    if (!Array.isArray(list) || !list.length) return 0;
    let n = 0;
    for (const r of list) {
      try {
        const mesh = this.meshAt(r.path); if (!mesh || !r.c) continue;
        const f = faceNear(mesh.geometry, r.c[0], r.c[1], r.c[2]);
        if (f < 0) continue;
        if (this.carve(mesh, f, { mode: r.mode, angle: r.angle, name: r.name })) n++;
      } catch (e) { console.warn('Could not restore a split surface', e); }
    }
    if (n) this.v.requestRender();
    return n;
  }

  // New model: forget everything and free what the scene no longer owns.
  clear() {
    for (const w of this.works) {
      const o = this.orig.get(w);
      if (o) { for (const k in o) if (o[k] && o[k].isTexture) o[k].dispose(); o.dispose(); }
    }
    for (const o of this.boxed) { const g = this.origGeo.get(o); if (g && g !== o.geometry) { g.disposeBoundsTree?.(); g.dispose(); } }
    this.works.clear(); this.boxed.clear(); this.boxCache.clear(); this.splitOf.clear();
    this.sel = null; this.lastPick = null;
    this.v.outline.enabled = false; this.v.outline.selectedObjects = [];
  }

  // ---------- Selection ----------
  select(m) {
    this.sel = m || null;
    this.v.outline.enabled = !!m;
    this.v.outline.selectedObjects = m ? this.meshesOf(m) : [];
    this.v.requestRender();
  }
  // Click in the view. Clicking glass again at the same spot steps to the surface behind it.
  pickAt(x, y) {
    const hits = this.v.pick(x, y, { all: true }).filter((hh) => hh.object !== this.v.groundMesh);
    const mats = [], on = [];
    for (const hh of hits) {
      const o = hh.object, m = Array.isArray(o.material) ? o.material[hh.face?.materialIndex ?? 0] : o.material;
      if (m && !m.userData?.noEdit && !mats.includes(m)) { mats.push(m); on.push(hh); }
      if (mats.length >= 6) break;
    }
    if (!mats.length) { this.lastPick = null; this.select(null); return null; }
    const now = performance.now(), L = this.lastPick;
    const same = L && Math.hypot(L.x - x, L.y - y) < 6 && L.list.length === mats.length && L.list.every((m, k) => m === mats[k]);
    let i = 0;
    if (same && now - L.t < 450) i = L.i; // second half of a double-click
    else if (same && mats[L.i] === this.sel && (L.i > 0 || see(mats[0]))) i = (L.i + 1) % mats.length;
    // The triangle under the cursor is kept as well as the material: splitting a surface off needs to know
    // where the click landed, not only what it landed on.
    this.lastPick = { x, y, t: now, list: mats, i, hits: on };
    this.select(mats[i]);
    const nm = mats[i].name || 'Unnamed material';
    if (i > 0) toast(`${nm}: surface ${i + 1} of ${mats.length} under the cursor.`);
    else if (mats.length > 1 && see(mats[0])) toast(`${nm} selected. Click the same spot again to select what is behind it.`);
    return mats[i];
  }

  // ---------- Working copies ----------
  adopt(m) {
    if (this.orig.has(m)) return m;
    const meshes = this.meshesOf(m);
    const w = m.isMeshPhysicalMaterial ? m.clone() : toPhysical(m);
    w.name = m.name;
    w.userData.uv = uvOf(m);
    w.userData.drop = []; w.userData.custom = [];
    patchEx(w);
    this.orig.set(w, m); this.works.add(w);
    this.replace(m, w);
    this.syncState(w, meshes);
    if (this.lastPick) this.lastPick.list = this.lastPick.list.map((x) => (x === m ? w : x));
    return w;
  }
  // The editable material for the current selection (created on the first edit).
  work() {
    if (!this.sel) return null;
    if (this.orig.has(this.sel)) return this.sel;
    const w = this.adopt(this.sel);
    this.select(w);
    this.markEdited();
    return w;
  }
  // Update the open panel in place (rebuilding it would interrupt a slider drag).
  markEdited() {
    const u = this.ui; if (!u) return;
    if (u.reset) u.reset.disabled = false;
    if (u.note) u.note.textContent = 'edited';
    if (u.meta && !u.meta.textContent.includes('changed')) u.meta.textContent += ' · changed from the original';
    if (u.item && !u.item.querySelector('i.edited')) u.item.querySelector('.t').append(h('i', { class: 'edited', text: 'edited' }));
  }
  edit(fn, { shadows = false } = {}) {
    const w = this.work(); if (!w) return null;
    withRealGlass(w, fn);
    patchEx(w);
    // Any material change can alter how mirror-like a surface is, so the reflection buffer rebuilds its list.
    if (this.v.reflectBuf) this.v.reflectBuf.dirty = true;
    if (shadows) this.syncShadows(w);
    this.v.requestRender();
    this.hooks.persist();
    return w;
  }
  // Keep section clipping, glass display mode and shadow casting consistent for a material entering the scene.
  syncState(m, meshes = this.meshesOf(m)) {
    const S = this.v.S;
    m.clippingPlanes = S.section.on && meshes.some((o) => !o.userData.noSection) ? (this.v.sectionPlanes || [this.v.sectionPlane]) : null;
    m.clipShadows = true; m.needsUpdate = true;
    if (m.isMeshPhysicalMaterial) setFastGlass(m, S.cam.glass !== 'refractive');
    this.syncShadows(m, meshes);
  }
  syncShadows(m, meshes = this.meshesOf(m)) {
    for (const o of meshes) o.castShadow = !arr(o.material).some(see);
    this.v.shadowsDirty();
  }
  disposeWorking(w, { keepUploads = false } = {}) {
    if (!keepUploads) for (const slot of w.userData.custom || []) { const k = this.texKeyFor(w, slot); if (k) idb.del(k); }
    for (const k of TEX_KEYS) { const t = w[k]; if (t && t.userData.owner === w.uuid) t.dispose(); }
    w.dispose();
  }
  reset() {
    const w = this.sel, o = w && this.orig.get(w);
    if (!o) { toast('This material has not been changed.'); return; }
    const meshes = this.meshesOf(w);
    this.restoreGeometry(meshes);
    this.replace(w, o);
    this.works.delete(w); this.orig.delete(w);
    this.disposeWorking(w);
    this.syncState(o, meshes);
    this.select(o);
    this.hooks.persist(); this.hooks.refresh();
    toast(`${o.name || 'Material'} is back to its original look.`);
  }
  resetAll() {
    for (const w of [...this.works]) {
      const o = this.orig.get(w); if (!o) continue;
      const meshes = this.meshesOf(w);
      this.restoreGeometry(meshes); this.replace(w, o);
      this.works.delete(w); this.orig.delete(w); this.disposeWorking(w, { keepUploads: true });
      this.syncState(o, meshes);
    }
    this.select(null);
  }

  // ---------- UVs ----------
  uvm(m, meshes) {
    if (m.userData.boxUV) return 1;
    if (m.userData.uvm > 0) return m.userData.uvm;
    if (!this.uvmCache.has(m)) this.uvmCache.set(m, uvMetres(meshes || this.meshesOf(m)));
    return this.uvmCache.get(m);
  }
  boxMeshes(meshes) {
    const ws = new THREE.Vector3();
    for (const o of meshes) {
      const src = this.origGeo.get(o) || o.geometry;
      o.getWorldScale(ws);
      const sc = (Math.abs(ws.x) + Math.abs(ws.y) + Math.abs(ws.z)) / 3;
      const key = src.uuid + '|' + sc.toFixed(5);
      let g = this.boxCache.get(key);
      if (!g) { g = boxUV(src.clone(), sc); try { g.computeBoundsTree(); } catch (e) { /* non-indexable */ } this.boxCache.set(key, g); }
      if (!this.origGeo.has(o)) this.origGeo.set(o, o.geometry);
      o.geometry = g; this.boxed.add(o);
    }
    this.gcBoxGeometry();
    this.v.shadowsDirty();
  }
  restoreGeometry(meshes) {
    let n = 0;
    for (const o of meshes) {
      const g = this.origGeo.get(o); if (!g) continue;
      o.geometry = g; this.origGeo.delete(o); this.boxed.delete(o); n++;
    }
    if (n) { this.gcBoxGeometry(); this.v.shadowsDirty(); }
    return n;
  }
  gcBoxGeometry() {
    const used = new Set();
    this.v.model?.traverse((o) => { if (o.isMesh) used.add(o.geometry); });
    for (const [k, g] of this.boxCache) if (!used.has(g)) { g.disposeBoundsTree?.(); g.dispose(); this.boxCache.delete(k); }
  }
  boxMap() {
    const w = this.work(); if (!w) return;
    const meshes = this.meshesOf(w), U = uvOf(w);
    if (!(U.tile > 0)) {
      // Keep the texture at about the size it appears now.
      const uvm = this.uvm(w, meshes), t = TEX_KEYS.map((k) => w[k]).find(Boolean);
      const rep = (t?.userData.base?.rx ?? t?.repeat.x ?? 1) * U.s;
      let tile = uvm > 0 && rep > 0 ? uvm / rep : 1.5;
      if (!(tile >= 0.05 && tile <= 20)) tile = 1.5;
      U.tile = +tile.toFixed(3);
    }
    w.userData.uv = U;
    this.boxMeshes(meshes);
    w.userData.boxUV = true; w.userData.uvm = 1;
    applyUV(w);
    this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    toast(`Texture coordinates rebuilt on ${meshes.length} object${meshes.length === 1 ? '' : 's'}. Texture size is now in metres.`);
  }
  restoreUVs() {
    const w = this.sel; if (!w) return;
    const meshes = this.meshesOf(w);
    const n = this.restoreGeometry(meshes);
    w.userData.boxUV = false;
    w.userData.uvm = uvMetres(meshes);
    if (!w.userData.preset) w.userData.uv = { ...uvOf(w), tile: null };
    applyUV(w);
    this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    toast(n ? 'Original texture coordinates restored.' : 'These objects already use their original texture coordinates.');
  }
  // Placement change from the UI (merges into the material's placement and reapplies it to every texture).
  placement(patch) {
    this.edit((w) => { w.userData.uv = { ...uvOf(w), ...patch }; applyUV(w); });
  }

  // ---------- Library ----------
  async applyLibrary(id) {
    const P = presetById[id]; if (!P || !this.sel) return;
    const slow = P.set && !hasSet(P.set);
    if (slow) { this.busy(true, `Preparing ${P.name.toLowerCase()} textures`); await frame(); if (!(await readySet(P.set))) { this.busy(false); toast(`Could not fetch the ${P.name.toLowerCase()} textures.`); return; } }
    let boxed = false;
    try {
      const w = this.work();
      const meshes = this.meshesOf(w);
      const keep = w.name;
      applyPreset(w, id);
      w.name = keep || P.name;
      w.userData.drop = []; w.userData.custom = [];
      if (P.set) {
        let uvm = w.userData.boxUV ? 1 : uvMetres(meshes);
        if (!(uvm > 0)) { this.boxMeshes(meshes); w.userData.boxUV = true; uvm = 1; boxed = true; }
        w.userData.uvm = uvm;
      }
      applyUV(w); patchEx(w);
      this.syncState(w, meshes);
    } catch (e) { console.error(e); toast('That finish could not be applied.', 'error'); }
    finally { if (slow) this.busy(false); }
    this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    if (boxed) toast('These objects had no usable texture coordinates, so new ones were generated from their shape.');
  }
  busy(on, msg) { this.v.dispatchEvent(new CustomEvent('busy', { detail: { on, msg } })); }

  // ---------- Textures ----------
  pickTexture(key) { this.texKey = key; document.getElementById('file-tex').click(); }
  async readImage(blob) {
    const url = URL.createObjectURL(blob);
    try { return await new THREE.TextureLoader().loadAsync(url); }
    finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  // Put an uploaded image into a slot with the colour space, wrapping and orientation the slot needs.
  setTexture(w, key, tex, name, flipY) {
    const ref = TEX_KEYS.map((k) => w[k]).find(Boolean);
    tex.flipY = flipY ?? (ref ? ref.flipY : !/^(GLB|GLTF)$/i.test(this.v.modelInfo?.format || ''));
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = textureSharpness(this.v.renderer);
    if (SRGB_KEYS.has(key)) tex.colorSpace = THREE.SRGBColorSpace;
    tex.name = name || '';
    tex.userData.owner = w.uuid; tex.userData.base = { rx: 1, ry: 1, ox: 0, oy: 0, r: 0 };
    w[key] = tex;
    if (key === 'roughnessMap') w.metalnessMap = tex; // glTF packing: green = roughness, blue = metalness
    if (key === 'specularIntensityMap') { shineFromImage(tex, exOf(w).shineInv); patchEx(w); } // grey picture → reflectivity
    w.userData.custom = [...new Set([...(w.userData.custom || []), key])];
    w.userData.drop = (w.userData.drop || []).filter((k) => k !== key);
    applyUV(w);
    w.needsUpdate = true;
  }
  texKeyFor(w, key) { const mk = this.hooks.modelKey?.(); return mk && w.userData.ek ? `${mk}|${w.userData.ek}|${key}` : null; }
  async loadTexture(key, file) {
    let tex;
    try { tex = await this.readImage(file); }
    catch (e) { toast('That image could not be read as a texture.', 'error'); return; }
    const w = this.edit((x) => {
      this.setTexture(x, key, tex, file.name);
      if (key === 'map') x.color.set('#ffffff');
      if (key === 'emissiveMap' && x.emissive.getHex() === 0) { x.emissive.set('#ffffff'); x.emissiveIntensity = Math.max(1, x.emissiveIntensity); }
    });
    this.hooks.refresh();
    const k = w && this.texKeyFor(w, key);
    if (k) idb.put(k, { blob: file, name: file.name, flipY: tex.flipY }).catch(() => { this.idbFailed = true; this.hooks.refresh(); });
  }
  removeTexture(key) {
    const k0 = this.sel && this.texKeyFor(this.sel, key);
    if (k0) idb.del(k0);
    this.edit((w) => {
      w[key] = null;
      if (key === 'roughnessMap') w.metalnessMap = null;
      w.userData.drop = [...new Set([...(w.userData.drop || []), key])];
      w.userData.custom = (w.userData.custom || []).filter((k) => k !== key);
      w.needsUpdate = true;
    });
    this.hooks.refresh();
  }

  // ---------- Saving ----------
  recordOf(w) {
    const R = realProps(w);
    return {
      preset: w.userData.preset || null,
      name: w.userData.customName || null,
      p: {
        color: hex(R.color), roughness: w.roughness, metalness: w.metalness,
        emissive: hex(w.emissive), emissiveIntensity: w.userData.baseEmissive ?? w.emissiveIntensity,
        opacity: R.opacity, transparent: R.transparent, side: w.side, alphaTest: w.alphaTest,
        transmission: R.transmission, ior: w.ior, thickness: w.thickness, dispersion: w.dispersion || 0,
        attenuationColor: hex(w.attenuationColor), attenuationDistance: isFinite(w.attenuationDistance) ? w.attenuationDistance : null,
        clearcoat: w.clearcoat, clearcoatRoughness: w.clearcoatRoughness,
        sheen: w.sheen, sheenRoughness: w.sheenRoughness, sheenColor: hex(w.sheenColor),
        specularIntensity: w.specularIntensity, specularColor: hex(w.specularColor),
        anisotropy: w.anisotropy || 0, anisotropyRotation: w.anisotropyRotation || 0,
        iridescence: w.iridescence || 0, iridescenceIOR: w.iridescenceIOR || 1.3,
        aoMapIntensity: w.aoMapIntensity, normalScale: [w.normalScale.x, w.normalScale.y], bumpScale: w.bumpScale,
        displacementScale: w.displacementScale ?? 1, displacementBias: w.displacementBias ?? 0,
        iridescenceThicknessRange: [...(w.iridescenceThicknessRange || [100, 400])],
      },
      flipG: !!w.userData.flipG,
      ex: exOf(w), uv: uvOf(w), box: !!w.userData.boxUV, drop: w.userData.drop || [],
      custom: [...(w.userData.custom || [])],
    };
  }
  serialize() {
    const out = {};
    for (const w of this.works) {
      const k = w.userData.ek; if (!k || !this.orig.has(w)) continue;
      out[k] = this.recordOf(w);
    }
    return out;
  }
  // ---------- Copy, paste, your own library ----------
  copy() {
    const m = this.sel; if (!m) return;
    const src = m.isMeshPhysicalMaterial ? m : toPhysical(m);
    const tex = {}; for (const k of TEX_KEYS) if (m[k]) tex[k] = m[k];
    this.clip = { rec: { ...this.recordOf(src), name: null, custom: [], drop: [] }, tex, from: m.name || 'material' };
    this.hooks.refresh();
    toast(`${m.name || 'Material'} copied. Select another material and choose Paste.`);
  }
  paste() {
    const c = this.clip; if (!c || !this.sel) return;
    const w = this.work(), meshes = this.meshesOf(w);
    this.applyRecord(w, { ...c.rec, box: !!w.userData.boxUV || !!c.rec.box });
    if (!c.rec.preset) {
      // The copied material's own pictures come along (each material keeps its own placement).
      for (const k of TEX_KEYS) { const t = c.tex[k]; w[k] = t ? Object.assign(t.clone(), { userData: { owner: w.uuid, base: t.userData.base || { rx: t.repeat.x, ry: t.repeat.y, ox: t.offset.x, oy: t.offset.y, r: t.rotation } } }) : null; }
      w.userData.custom = []; w.userData.drop = TEX_KEYS.filter((k) => !c.tex[k]);
      if (TEX_KEYS.some((k) => w[k]) && !meshes.some((o) => o.geometry.attributes.uv)) { this.boxMeshes(meshes); w.userData.boxUV = true; w.userData.uvm = 1; }
      applyUV(w); w.needsUpdate = true;
    }
    this.syncState(w, meshes);
    this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    toast(`Pasted the look of ${c.from}.`);
  }
  saveToLibrary() {
    const m = this.sel; if (!m) return;
    const src = m.isMeshPhysicalMaterial ? m : toPhysical(m);
    const rec = { ...this.recordOf(src), name: null, custom: [], drop: [], box: false };
    const list = myLib.get().filter((x) => x.name !== (m.name || 'Material'));
    list.unshift({ name: m.name || 'Material', color: rec.p.color, metal: rec.p.metalness > 0.5, glass: rec.p.transmission > 0 || rec.ex.water > 0, rec });
    if (!myLib.set(list.slice(0, 40))) { toast('This browser has no room left to save materials.', 'error'); return; }
    this.hooks.refresh();
    toast(`${m.name || 'Material'} saved to your materials. It is offered for every model in this browser.`);
  }
  applyMine(item) {
    if (!this.sel) return;
    const w = this.work(), meshes = this.meshesOf(w);
    this.applyRecord(w, { ...item.rec, box: !!w.userData.boxUV, drop: w.userData.drop || [] });
    this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    void meshes;
  }
  kindOfLook(m) {
    const ex = exOf(m), R = m.isMeshPhysicalMaterial ? realProps(m) : m;
    if (ex.water > 0) return 'water';
    if (R.transmission > 0) return 'glass';
    if (m.emissive && m.emissive.getHex() !== 0 && (m.emissiveIntensity || 0) >= 1 && !m.emissiveMap) return 'light';
    if ((m.metalness || 0) > 0.5) return 'metal';
    if ((m.sheen || 0) > 0) return 'fabric';
    if (ex.trans > 0.3) return 'translucent';
    return 'standard';
  }
  // Switch the kind: sets only what defines that kind and leaves colour and textures alone.
  async setKind(kind) {
    if (kind === 'water') { await this.applyLibrary('water'); return; }
    const prev = this.sel ? this.kindOfLook(this.sel) : 'standard', was = prev === 'water';
    if (was) { const w = this.work(); for (const k of TEX_KEYS) w[k] = null; w.color.set('#c9c4bb'); w.roughness = 0.6; }
    this.edit((w) => {
      w.userData.ex = { ...exOf(w), water: 0 };
      const ex = w.userData.ex;
      const plain = () => { w.metalness = 0; w.transmission = 0; w.userData.glass = false; w.sheen = 0; if (prev === 'light') { w.emissiveIntensity = 0; w.userData.baseEmissive = 0; } ex.trans = 0; ex.sss = 0; if (w.opacity >= 1) w.transparent = false; };
      plain();
      if (kind === 'metal') { w.metalness = 1; w.roughness = Math.min(w.roughness, 0.35); const l = {}; w.color.getHSL(l); if (!w.map && l.l < 0.3) w.color.setHSL(l.h, l.s, 0.6); }
      else if (kind === 'glass') { Object.assign(w, { transmission: 1, roughness: Math.min(w.roughness, 0.05), ior: 1.52, thickness: 0.012, opacity: 1, transparent: false }); w.userData.glass = true; if (!w.map) { const l = {}; w.color.getHSL(l); if (l.l < 0.75) w.color.setHSL(l.h, l.s * 0.6, 0.85); } }
      else if (kind === 'fabric') { w.sheen = 0.6; w.sheenRoughness = 0.6; if (w.sheenColor.getHex() === 0) w.sheenColor.set('#ffffff'); w.roughness = Math.max(w.roughness, 0.8); }
      else if (kind === 'translucent') { ex.sss = Math.max(ex.sss, 0.4); ex.trans = 0.9; ex.thick = 0.008; }
      else if (kind === 'light') { if (w.emissive.getHex() === 0) w.emissive.set('#fff1dc'); w.emissiveIntensity = Math.max(w.emissiveIntensity || 0, 4); w.userData.baseEmissive = w.emissiveIntensity; }
      w.needsUpdate = true;
    }, { shadows: true });
    const w = this.sel; if (w) { setFastGlass(w, false); this.syncState(w); }
    this.hooks.refresh();
  }
  // Re-apply saved edits to a freshly loaded model. Returns the number of materials restored.
  async load(data, { replace = false } = {}) {
    if (replace) this.resetAll();
    if (!data || typeof data !== 'object') return 0;
    const byKey = new Map();
    for (const m of this.materials().keys()) if (m.userData.ek) byKey.set(m.userData.ek, m);
    const todo = Object.entries(data).filter(([k]) => byKey.has(k));
    if (!todo.length) return 0;
    const slow = todo.some(([, r]) => r.preset && presetById[r.preset]?.set && !hasSet(presetById[r.preset].set));
    if (slow) { this.busy(true, 'Restoring material edits'); await frame(); for (const [, r] of todo) if (r.preset && presetById[r.preset]?.set) await readySet(presetById[r.preset].set); }
    let n = 0;
    try {
      for (const [k, r] of todo) {
        try {
          const w = this.adopt(byKey.get(k));
          this.applyRecord(w, r); n++;
          for (const slot of Array.isArray(r.custom) ? r.custom : []) {
            if (!TEX_KEYS.includes(slot)) continue;
            const key = this.texKeyFor(w, slot);
            const rec = key && await idb.get(key).catch(() => null);
            if (rec?.blob) { try { this.setTexture(w, slot, await this.readImage(rec.blob), rec.name, rec.flipY); } catch (e) { /* unreadable image */ } }
          }
        } catch (e) { console.warn('Could not restore material', k, e); }
      }
    } finally { if (slow) this.busy(false); }
    this.v.requestRender();
    return n;
  }
  applyRecord(w, r) {
    const meshes = this.meshesOf(w);
    if (w.userData.fastGlass) setFastGlass(w, false);
    if (r.preset && presetById[r.preset]) { const keep = w.name; applyPreset(w, r.preset); w.name = keep; }
    for (const [k, v] of Object.entries(r.p || {})) {
      if (k === 'attenuationDistance') { w.attenuationDistance = v === null ? Infinity : +v; continue; }
      if (k === 'normalScale') { if (Array.isArray(v)) w.normalScale.set(+v[0] || 0, +v[1] || 0); continue; }
      if (k === 'iridescenceThicknessRange') { if (Array.isArray(v)) w.iridescenceThicknessRange = [+v[0] || 100, +v[1] || 400]; continue; }
      if (w[k] && w[k].isColor) { if (typeof v === 'string') w[k].set(v); }
      else if (typeof v === typeof w[k]) w[k] = v;
    }
    if (w.userData.interiorLight) w.userData.baseEmissive = w.emissiveIntensity;
    if (r.name) { w.name = r.name; w.userData.customName = r.name; }
    w.userData.flipG = !!r.flipG;
    w.userData.ex = { ...EX_DEF, ...(r.ex || {}) };
    w.userData.uv = { ...UV_DEF, ...(r.uv || {}) };
    const drop = Array.isArray(r.drop) ? r.drop.filter((k) => TEX_KEYS.includes(k)) : [];
    for (const k of drop) { w[k] = null; if (k === 'roughnessMap') w.metalnessMap = null; }
    w.userData.drop = drop; w.userData.custom = [];
    if (r.box) { this.boxMeshes(meshes); w.userData.boxUV = true; w.userData.uvm = 1; }
    else if (w.userData.uv.tile > 0) w.userData.uvm = uvMetres(meshes);
    applyUV(w); patchEx(w);
    w.needsUpdate = true;
    this.syncState(w, meshes);
  }

  // ---------- Panel ----------
  sec(p, title, open, note) {
    const body = section(p, title, { open: this.secOpen.has(title) ? this.secOpen.get(title) : open, note });
    const d = body.parentElement;
    d.addEventListener('toggle', () => this.secOpen.set(title, d.open));
    return body;
  }
  swatchStyle(m) {
    const P = m.userData.preset && presetById[m.userData.preset];
    let img = P && P.set && !P.normalOnly ? getSwatch(P.set) : null;
    if (!img && m.map) img = textureThumb(m.map, 40);
    const c = hex(m.isMeshPhysicalMaterial ? realProps(m).color : m.color);
    return img ? `background-image:url(${img});background-color:${c};background-blend-mode:multiply` : `background:${c}`;
  }

  pane(p) {
    const map = this.materials();
    if (!map.size) { p.append(h('div', { class: 'empty', text: 'Load a model to edit its materials.' })); return; }
    if (this.v.renderMode && this.v.renderMode !== 'final') {
      const n = h('div', { class: 'note' }, h('span', { text: 'Material changes only show in the Final render view.' }));
      n.append(button(null, { label: 'Show final render', kind: 'sm', onClick: () => this.hooks.setRenderMode('final') }));
      p.append(n);
    }
    if (this.sel && !map.has(this.sel)) this.select(null);
    const s = this.sec(p, 'In this model', true, String(map.size));
    const q = h('input', { class: 'field', type: 'search', id: 'mat-search', placeholder: 'Filter materials', 'aria-label': 'Filter materials' });
    s.append(q);
    const list = h('div', { class: 'list', id: 'mat-list' });
    const items = []; let cur = null;
    for (const [mat, meshes] of map) {
      const edited = this.orig.has(mat);
      const it = h('button', { class: 'item', type: 'button', 'aria-current': String(mat === this.sel) });
      it.innerHTML = `<span class="sw-img" style="${this.swatchStyle(mat)}"></span><span class="t"><b></b><small></small></span>`;
      it.querySelector('b').textContent = mat.name || 'Unnamed material';
      const fin = mat.userData.preset ? presetById[mat.userData.preset]?.name : kindOf(mat);
      it.querySelector('small').textContent = `${meshes.length} object${meshes.length === 1 ? '' : 's'} · ${fin}`;
      if (edited) it.querySelector('.t').append(h('i', { class: 'edited', text: 'edited' }));
      else if (mat.userData.autoNotes?.length) it.querySelector('.t').append(h('i', { class: 'edited auto', text: 'enhanced', title: 'Added automatically: ' + mat.userData.autoNotes.join(', ') }));
      it.addEventListener('click', () => { this.select(mat); this.hooks.refresh(); });
      items.push([it, (mat.name || '').toLowerCase()]);
      list.append(it);
      if (mat === this.sel) cur = it;
    }
    q.addEventListener('input', () => { const v = q.value.toLowerCase(); for (const [it, n] of items) it.hidden = !!v && !n.includes(v); });
    s.append(list);
    if (cur) requestAnimationFrame(() => { const top = cur.offsetTop - list.offsetTop; if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - cur.offsetHeight) list.scrollTop = top - 60; });
    this.ui = { item: cur };
    if (!this.sel) { p.append(h('div', { class: 'empty', text: 'Click a surface in the view, or pick a material from the list, to edit it.' })); return; }
    this.editor(p, map.get(this.sel) || []);
  }

  editor(p, meshes) {
    const m = this.sel, phys = m.isMeshPhysicalMaterial, R = phys ? realProps(m) : m;
    const ex = exOf(m), U = uvOf(m), edited = this.orig.has(m);
    const val = (k, d) => (m[k] === undefined || m[k] === null ? d : m[k]);
    const E = (fn, o) => this.edit(fn, o);
    const rr = () => this.hooks.refresh();
    const P = m.userData.preset && presetById[m.userData.preset];
    const kind = this.kindOfLook(m), all = !!this.showAll, water = kind === 'water', glass = R.transmission > 0;
    const setEx = (k) => (v) => E((w) => { w.userData.ex = { ...exOf(w), [k]: v }; });

    // Header
    const hd = this.sec(p, 'Selected material', true, edited ? 'edited' : kindOf(m));
    const name = h('input', { class: 'field', id: 'mat-name', value: m.name || '', 'aria-label': 'Material name' });
    name.addEventListener('change', () => { E((w) => { w.name = name.value; w.userData.customName = name.value; }); rr(); });
    hd.append(name);
    const meta = h('p', { class: 'mat-meta', text: `Used on ${meshes.length} object${meshes.length === 1 ? '' : 's'}${P ? ` · ${P.name} finish` : ''}${edited ? ' · changed from the original' : ''}` });
    hd.append(meta);
    // Kind: one tap sets up the material as metal, glass, water and so on, and trims the controls to match.
    const kinds = h('div', { class: 'chips mat-kinds', role: 'group', 'aria-label': 'Material kind' });
    for (const [id, label] of KINDS) {
      const c = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(id === kind), text: label });
      c.addEventListener('click', () => { if (id !== kind) this.setKind(id); });
      kinds.append(c);
    }
    hd.append(kinds);
    const ra = row(hd, 'fill');
    const rb = button(ra, { label: 'Reset', kind: 'danger', title: 'Put back the material as it was in the model, including its texture coordinates', onClick: () => this.reset() });
    rb.disabled = !edited;
    Object.assign(this.ui, { reset: rb, meta, note: hd.parentElement.querySelector('summary em') });
    button(ra, { label: 'Copy', title: 'Copy this material\'s look', onClick: () => this.copy() });
    const pb = button(ra, { label: 'Paste', title: this.clip ? `Give this material the look of ${this.clip.from}` : 'Copy a material first', onClick: () => this.paste() });
    pb.disabled = !this.clip;
    button(ra, { label: 'Save', title: 'Keep this look in your own materials, for any model', onClick: () => this.saveToLibrary() });

    // This surface. When a model was exported without material IDs, a whole building can share one material
    // and there is otherwise no way to make one wall different. Splitting carves the clicked surface out.
    const parent = this.splitParent(m);
    const canSplit = !!this.splitTarget();
    const sp = this.sec(p, 'This surface', !!parent, parent ? 'split off' : undefined);
    sp.append(h('p', { class: 'lede', text: parent
      ? `Carved out of ${parent.name || 'another material'}. Edits here leave the rest of that material alone.`
      : 'Click a surface in the view and split it off into a material of its own. Use this when the model came out of the modelling software without a separate material for each surface.' }));
    select(sp, { label: 'How far it spreads', value: this.spread.mode, options: SPREAD,
      hint: 'From the triangle under the cursor: on its own, across the flat face it belongs to, round a curve while the bend stays gentle, or over everything joined to it.',
      onChange: (v) => { this.spread.mode = v; rr(); } });
    if (this.spread.mode === 'flat' || this.spread.mode === 'smooth') {
      slider(sp, { label: 'Stop at a bend of', min: 1, max: 80, step: 1, value: this.spread.angle, def: 15, fmt: (v) => `${v}\u00b0`,
        hint: 'How sharply the surface may turn before the split stops there. Small keeps to one flat panel; large runs over gentle curves and shallow folds.',
        onChange: (v) => { this.spread.angle = v; } });
    }
    const rs = row(sp, 'fill');
    const sb = button(rs, { label: 'Split off this surface', ic: 'cut', onClick: () => this.splitSurface() });
    sb.disabled = !canSplit;
    if (!canSplit) sp.append(h('small', { style: 'color:var(--faint);font-size:11px', text: 'Click a surface in the view first.' }));
    if (parent) button(rs, { label: 'Merge back', kind: 'danger', title: `Put these triangles back into ${parent.name || 'the material it came from'}`, onClick: () => this.mergeBack(m) });

    // Library
    const mine = myLib.get();
    const lib = this.sec(p, 'Library', false, String(PRESETS.length + mine.length));
    const det = lib.parentElement;
    const fill = () => {
      if (lib.dataset.done) return; lib.dataset.done = '1';
      if (mine.length) {
        lib.append(h('div', { class: 'lib-group', text: 'Your materials' }));
        const grid = h('div', { class: 'lib' });
        for (const it of mine) {
          const b = h('button', { type: 'button', title: it.name });
          const bg = it.glass ? `background:linear-gradient(135deg,#e9f3f2 0%,${it.color} 55%,#9fb9b6 100%)` : it.metal ? `background:linear-gradient(135deg,#fff 0%,${it.color} 40%,#55585c 100%)` : `background:${it.color}`;
          b.innerHTML = `<span class="sw-img" style="${bg}"></span><span></span>`;
          b.lastChild.textContent = it.name;
          b.addEventListener('click', () => this.applyMine(it));
          // A real button removes it, so it works with a keyboard and on touch screens too.
          const x = h('button', { type: 'button', class: 'mine-x', title: `Remove ${it.name} from your materials`, 'aria-label': `Remove ${it.name} from your materials`, text: '\u2715' });
          x.addEventListener('click', () => { myLib.set(myLib.get().filter((y) => y.name !== it.name)); toast(`${it.name} removed from your materials.`); rr(); });
          grid.append(h('div', { class: 'mine' }, b, x));
        }
        lib.append(grid);
      }
      for (const g of GROUPS) {
        const ps = PRESETS.filter((x) => x.group === g); if (!ps.length) continue;
        lib.append(h('div', { class: 'lib-group', text: g }));
        const grid = h('div', { class: 'lib' });
        for (const Q of ps) {
          const b = h('button', { type: 'button', title: Q.name, 'aria-pressed': String(m.userData.preset === Q.id) });
          const sw = Q.set && !Q.normalOnly ? getSwatch(Q.set) : null;
          const col = Q.p.color || (Q.glass ? '#bcd6d2' : '#dddddd');
          const bg = sw ? `background-image:url(${sw});background-color:${col};background-blend-mode:multiply`
            : Q.water ? `background:linear-gradient(160deg,#eaf6f7 0%,${col} 45%,${col} 100%)`
              : Q.glass ? `background:linear-gradient(135deg,#e9f3f2 0%,${col} 55%,#9fb9b6 100%)`
                : Q.p.metalness ? `background:linear-gradient(135deg,#fff 0%,${col} 40%,#55585c 100%)` : `background:${col}`;
          b.innerHTML = `<span class="sw-img" style="${bg}"></span><span></span>`;
          b.lastChild.textContent = Q.name;
          b.addEventListener('click', () => this.applyLibrary(Q.id));
          grid.append(b);
        }
        lib.append(grid);
      }
    };
    if (det.open) fill();
    det.addEventListener('toggle', () => { if (det.open) fill(); });

    // Water has its own short set of controls.
    if (water) {
      const ws = this.sec(p, 'Water', true, 'moving');
      color(ws, { label: 'Water colour', value: hex(R.color), onInput: (v) => E((w) => w.color.set(v)) });
      slider(ws, { label: 'Depth', min: 0.05, max: 5, step: 0.01, value: ex.wMurk, def: 0.8, fmt: fmt.n(2), hint: 'Low = shallow and clear, you see the bottom. High = deep, the water takes its own colour.', onInput: setEx('wMurk') });
      slider(ws, { label: 'Ripple size', min: log2(0.2), max: log2(30), step: 0.01, value: log2(ex.wSize), def: log2(3), fmt: (v) => len(pow2(v)), hint: 'Small for a pool or pond, large for the sea.', onInput: (v) => setEx('wSize')(+pow2(v).toFixed(3)) });
      slider(ws, { label: 'Ripple height', min: 0, max: 2, step: 0.01, value: ex.wHeight, def: 0.4, fmt: fmt.n(2), hint: '0 is a mirror-flat surface.', onInput: setEx('wHeight') });
      slider(ws, { label: 'Movement', min: 0, max: 4, step: 0.01, value: ex.wSpeed, def: 1, fmt: fmt.n(2), hint: '0 keeps the water still (and saves drawing while nothing else moves).', onInput: setEx('wSpeed') });
      slider(ws, { label: 'Surface blur', min: 0, max: 0.4, step: 0.005, value: val('roughness', 0.04), def: 0.04, fmt: fmt.n(2), hint: 'Softens the reflections, as on a breezy day.', onInput: (v) => E((w) => { w.roughness = v; }) });
      slider(ws, { label: 'Reflections', min: 0, max: 3, step: 0.01, value: ex.reflect, def: 1, fmt: fmt.pct, onInput: setEx('reflect') });
      ws.append(h('small', { class: 'mat-note', text: 'Water mirrors the sky more the lower you look across it, and shows what is under it when you look down.' }));
      return;
    }

    // Base colour
    const bc = this.sec(p, 'Base colour', true);
    color(bc, { label: 'Colour', value: hex(R.color), onInput: (v) => E((w) => w.color.set(v)) });
    this.slot(bc, m, 'map', 'Colour map', 'Multiplied by the colour above.');
    if (m.map) {
      const adj = ex.hue !== 0 || ex.sat !== 1 || ex.bright !== 1 || ex.contrast !== 1 || ex.vary > 0;
      const ta = h('details', { class: 'sub' }, h('summary', { text: adj ? 'Adjust colour map · changed' : 'Adjust colour map' }));
      ta.open = this.secOpen.get('adj') ?? adj;
      ta.addEventListener('toggle', () => this.secOpen.set('adj', ta.open));
      const tb = h('div', { class: 'sub-body' }); ta.append(tb); bc.append(ta);
      slider(tb, { label: 'Brightness', min: 0.2, max: 2.5, step: 0.01, value: ex.bright, def: 1, fmt: fmt.pct, onInput: setEx('bright') });
      slider(tb, { label: 'Contrast', min: 0.3, max: 2.5, step: 0.01, value: ex.contrast, def: 1, fmt: fmt.pct, onInput: setEx('contrast') });
      slider(tb, { label: 'Saturation', min: 0, max: 2, step: 0.01, value: ex.sat, def: 1, fmt: fmt.pct, onInput: setEx('sat') });
      slider(tb, { label: 'Hue', min: -180, max: 180, step: 1, value: ex.hue, def: 0, fmt: fmt.deg, onInput: setEx('hue') });
      slider(tb, { label: 'Hide repeats', min: 0, max: 1, step: 0.01, value: ex.vary, def: 0, fmt: fmt.pct, hint: 'Adds broad light and dark patches so a tiled texture stops showing its pattern on large surfaces.', onInput: setEx('vary') });
    }

    // Surface
    const sf = this.sec(p, 'Surface', true);
    slider(sf, { label: 'Roughness', min: 0, max: m.roughnessMap ? 2 : 1, step: 0.005, value: val('roughness', 1), def: m.roughnessMap ? 1 : undefined, fmt: fmt.n(2), hint: m.roughnessMap ? 'Multiplies the roughness map.' : 'Low = sharp, mirror-like reflections. High = matte.', onInput: (v) => E((w) => { w.roughness = v; }) });
    if (!glass || all) slider(sf, { label: 'Metalness', min: 0, max: 1, step: 0.01, value: val('metalness', 0), def: 0, fmt: fmt.n(2), onInput: (v) => E((w) => { w.metalness = v; }), onChange: () => rr() });
    this.slot(sf, m, 'roughnessMap', 'Roughness / metal map', 'Green channel = roughness, blue = metalness.');
    if (m.roughnessMap) slider(sf, { label: 'Roughness map contrast', min: 0, max: 3, step: 0.01, value: ex.rc, def: 1, fmt: fmt.pct, hint: 'Higher makes worn and polished patches stand apart; 0 evens the surface out.', onInput: setEx('rc') });
    this.slot(sf, m, 'normalMap', 'Normal map', 'Fine surface relief.');
    if (!m.normalMap && m.map) {
      const r0 = row(sf, 'fill');
      button(r0, { label: 'Generate relief from colour map', ic: 'effects', title: 'Works out bumps (a normal map) and roughness variation from the colour picture', onClick: () => { E((w) => { const g = generateFrom(w.map); if (!g) { toast('That colour map cannot be read.'); return; } w.normalMap = g.normal; w.normalScale.set(0.6, 0.6); if (!w.roughnessMap) w.roughnessMap = g.rough; w.needsUpdate = true; }); this.hooks.refresh(); } });
    }
    if (m.normalMap) {
      const ns = m.normalScale;
      slider(sf, { label: 'Relief strength', min: 0, max: 3, step: 0.01, value: Math.abs(ns.x), def: 1, fmt: fmt.n(2), onInput: (v) => E((w) => { w.normalScale.set(v * (Math.sign(w.normalScale.x) || 1), v * (Math.sign(w.normalScale.y) || 1)); }) });
      toggle(sf, { label: 'Invert relief', hint: 'Turns the bumps inside out: raised parts become recessed and grooves stand out. Use it when joints, grain or engraving look the wrong way round.', value: ns.x < 0, onChange: (v) => E((w) => { const a = Math.abs(w.normalScale.x), b = Math.abs(w.normalScale.y), gy = w.userData.flipG ? -1 : 1; w.normalScale.set(v ? -a : a, (v ? -b : b) * gy); }) });
      toggle(sf, { label: 'Flip green channel', hint: 'For DirectX-style normal maps, where light seems to come from below: flips the relief top to bottom only.', value: !!m.userData.flipG, onChange: (v) => E((w) => { w.normalScale.y *= -1; w.userData.flipG = v; }) });
    }
    if (all || m.bumpMap) {
      this.slot(sf, m, 'bumpMap', 'Height map', 'A grey picture: white is high, black is low. Use when you have no normal map.');
      if (m.bumpMap) slider(sf, { label: 'Height strength', min: -5, max: 5, step: 0.01, value: val('bumpScale', 1), def: 1, fmt: fmt.n(2), onInput: (v) => E((w) => { w.bumpScale = v; }) });
    }
    // Displacement moves the vertices themselves rather than faking relief in the shading, so what it can do
    // depends entirely on how finely the surface is divided: on a wall built from two triangles it does
    // nothing whatever the strength. The reading underneath says how much there is to work with, so a
    // setting that cannot bite says so instead of looking broken.
    if (all || m.displacementMap) {
      this.slot(sf, m, 'displacementMap', 'Displacement map', 'A grey picture that moves the surface itself: white outward, black inward. It can only move points that already exist, so the geometry has to be finely divided. For relief without that, use a normal or height map.');
      if (m.displacementMap) {
        slider(sf, { label: 'Displacement', min: -1, max: 1, step: 0.005, value: val('displacementScale', 1), def: 1, fmt: fmt.n(3), hint: 'How far the surface moves, in metres, between the darkest and lightest parts of the picture.', onInput: (v) => E((w) => { w.displacementScale = v; }) });
        slider(sf, { label: 'Displacement offset', min: -1, max: 1, step: 0.005, value: val('displacementBias', 0), def: 0, fmt: fmt.n(3), hint: 'Shifts the whole surface in or out. Set it to minus half the displacement to keep the middle of the picture where the surface was.', onInput: (v) => E((w) => { w.displacementBias = v; }) });
        const dens = this.meshDensity(m);
        if (dens) sf.append(h('small', { style: `display:block;margin:-2px 0 8px;font-size:11px;color:var(--${dens.coarse ? 'cool-text' : 'faint'})`,
          text: dens.coarse
            ? `These surfaces carry about one point every ${dens.spacing} - too coarse for displacement to show. Divide the mesh more finely, or use a normal map instead.`
            : `These surfaces carry about one point every ${dens.spacing}, fine enough for displacement to show.` }));
      }
    }
    if (all || m.aoMap) this.slot(sf, m, 'aoMap', 'Ambient occlusion map', 'Darkens crevices; uses the first UV set.');
    if (m.aoMap) slider(sf, { label: 'Occlusion strength', min: 0, max: 1.5, step: 0.01, value: val('aoMapIntensity', 1), def: 1, fmt: fmt.n(2), onInput: (v) => E((w) => { w.aoMapIntensity = v; }) });
    toggle(sf, { label: 'Double-sided', hint: 'Draw back faces too (thin walls, leaves, curtains).', value: m.side === THREE.DoubleSide, onChange: (v) => E((w) => { w.side = v ? THREE.DoubleSide : THREE.FrontSide; w.needsUpdate = true; }, { shadows: true }) });

    // Reflections
    const rf = this.sec(p, 'Reflections', true);
    slider(rf, { label: 'Environment reflections', min: 0, max: 3, step: 0.01, value: ex.reflect, def: 1, fmt: fmt.pct, hint: 'How strongly the sky or HDRI is reflected. Smoother surfaces show it more clearly.', onInput: setEx('reflect') });
    slider(rf, { label: 'Mirrors the room', min: 0, max: 3, step: 0.01, value: ex.ssr ?? 1, def: 1, fmt: fmt.pct, hint: 'How much of the surroundings this surface mirrors back: the walls, furniture and people near it, not just the sky. Only smooth surfaces show it, and only on the High quality setting with Reflections switched on in Effects.', onInput: setEx('ssr') });
    if (!glass || all) slider(rf, { label: 'Specular', min: 0, max: 2, step: 0.01, value: val('specularIntensity', 1), def: 1, fmt: fmt.pct, hint: 'Face-on reflectivity of non-metals, for sun highlights and reflections. 0 removes them.', onInput: (v) => E((w) => { w.specularIntensity = v; }) });
    if (phys && (val('metalness', 0) > 0.3 || all)) {
      slider(rf, { label: 'Brushed', min: 0, max: 1, step: 0.01, value: val('anisotropy', 0), def: 0, fmt: fmt.pct, hint: 'Stretches highlights along the grain, like brushed steel or aluminium.', onInput: (v) => E((w) => { w.anisotropy = v; }), onChange: () => rr() });
      if (val('anisotropy', 0) > 0) this.slot(rf, m, 'anisotropyMap', 'Brushed map', 'Red and green give the grain direction, blue its strength, so the brushing can change across the surface.');
      if (val('anisotropy', 0) > 0) slider(rf, { label: 'Brush direction', min: 0, max: 180, step: 1, value: Math.round(THREE.MathUtils.radToDeg(val('anisotropyRotation', 0))), def: 0, fmt: fmt.deg, onInput: (v) => E((w) => { w.anisotropyRotation = THREE.MathUtils.degToRad(v); }) });
    }
    if (val('iridescence', 0) > 0) {
      this.slot(rf, m, 'iridescenceMap', 'Iridescence map', 'Grey: where the coating is, and how strongly.');
      this.slot(rf, m, 'iridescenceThicknessMap', 'Film thickness map', 'Grey: black is the thinnest film in the range below, white the thickest. This is what makes the colours swirl rather than shift evenly.');
      const rng = m.iridescenceThicknessRange || [100, 400];
      slider(rf, { label: 'Film thickness', min: 10, max: 1200, step: 5, value: rng[1], def: 400, fmt: fmt.n(0),
        hint: 'How thick the coating is, in nanometres, where the thickness map is white. Thicker films run through more colours.',
        onInput: (v) => E((w) => { w.iridescenceThicknessRange = [(w.iridescenceThicknessRange || [100, 400])[0], v]; }) });
    }
    if (all || val('iridescence', 0) > 0 || kind === 'glass' || kind === 'metal') slider(rf, { label: 'Iridescence', min: 0, max: 1, step: 0.01, value: val('iridescence', 0), def: 0, fmt: fmt.pct, hint: 'A thin coating that shifts colour with the viewing angle: coated glazing, anodised or heat-tinted metal, pearl.', onInput: (v) => E((w) => { w.iridescence = v; }) });
    // Shine map: a grey picture saying where the surface is shiny (white) and matte (black).
    if (phys && !ex.water) {
      this.slot(rf, m, 'specularIntensityMap', 'Shine map', 'A grey picture: white is shiny, black is matte. For glossy tiles with matte grout, polished or worn patches, painted wet areas.');
      if (m.specularIntensityMap?.userData?.shine) {
        slider(rf, { label: 'Shine map strength', min: 0, max: 1, step: 0.01, value: ex.shineStr ?? 1, def: 1, fmt: fmt.pct, hint: 'How strongly the map shows. At 0% the surface looks as it does without the map.', onInput: setEx('shineStr') });
        slider(rf, { label: 'Shine map size', min: -3.32, max: 3.32, step: 0.01, value: Math.log2(ex.shineSize || 1), def: 0, fmt: (v) => `${(2 ** v).toFixed(2)}×`, hint: 'How large the shine map is laid out against the colour map: larger for patches spread over many tiles, smaller for fine detail.', onInput: (v) => E((w) => { w.userData.ex = { ...exOf(w), shineSize: 2 ** v }; applyUV(w); }) });
        slider(rf, { label: 'Gloss on white parts', min: 0, max: 1, step: 0.01, value: ex.gloss, def: 0.6, fmt: fmt.pct, hint: 'How much smoother the white parts are than the Roughness set above, so their reflections are sharper. 100% is polished.', onInput: setEx('gloss') });
        slider(rf, { label: 'Matte on black parts', min: 0, max: 1, step: 0.01, value: ex.matte ?? 0.7, def: 0.7, fmt: fmt.pct, hint: 'How much of their reflection the black parts lose. Real surfaces always reflect a little at a low angle, so 100% (none at all) suits only dusty or sooty areas.', onInput: setEx('matte') });
        slider(rf, { label: 'White parts as water', min: 0, max: 1, step: 0.01, value: ex.shineWet || 0, def: 0, fmt: fmt.pct, hint: 'Turns the white parts into standing water: level, mirror-smooth, the surface under it darker. For puddles you have painted yourself; for automatic ones use Wet surface below.', onInput: setEx('shineWet'), onChange: () => rr() });
        toggle(rf, { label: 'Invert shine map', hint: 'Reads the picture the other way round: black is shiny, white is matte (as in a roughness map).', value: !!ex.shineInv, onChange: (v) => E((w) => { w.userData.ex = { ...exOf(w), shineInv: v }; if (w.specularIntensityMap?.userData?.shine) shineFromImage(w.specularIntensityMap, v); }) });
      }
    }
    if (all) color(rf, { label: 'Specular tint', value: hex(m.specularColor), onInput: (v) => E((w) => w.specularColor.set(v)) });
    if (!glass) slider(rf, { label: 'Index of refraction', min: 1, max: 2.5, step: 0.01, value: val('ior', 1.5), def: 1.5, fmt: fmt.n(2), hint: '1.33 water, 1.5 glass and plastics, 1.6 to 1.7 stone and lacquer. Higher reflects more.', onInput: (v) => E((w) => { w.ior = v; }) });

    // Wet surface: damp through, and puddles lying in its dips.
    if (phys && !glass && !ex.water) {
      const wetOn = ex.damp > 0 || ex.pud > 0;
      const ws = this.sec(p, 'Wet surface', wetOn, wetOn ? (ex.pud > 0 ? 'puddles' : 'damp') : '');
      slider(ws, { label: 'Damp', min: 0, max: 1, step: 0.01, value: ex.damp || 0, def: 0, fmt: fmt.pct, hint: 'The whole surface wet through, as after rain: stone, concrete, timber and other rough surfaces go darker and richer in colour, and everything gets glossier.', onInput: setEx('damp'), onChange: () => rr() });
      slider(ws, { label: 'Puddles', min: 0, max: 0.9, step: 0.01, value: ex.pud || 0, def: 0, fmt: fmt.pct, hint: 'How much of the level ground is under water. Puddles gather in the same low spots and spread as this rises; slopes and walls stay clear. They are laid out on the ground itself, so they never repeat like a tiled picture.', onInput: setEx('pud'), onChange: () => rr() });
      if (ex.pud > 0) {
        slider(ws, { label: 'Puddle size', min: 0.3, max: 10, step: 0.05, value: ex.pudSize, def: 2.5, fmt: fmt.m, hint: 'Roughly how far apart the low spots are: small for a patio, large for a car park or road.', onInput: setEx('pudSize') });
        slider(ws, { label: 'Puddle reflection', min: 0, max: 2, step: 0.01, value: ex.pudRefl ?? 1, def: 1, fmt: fmt.pct, hint: 'How strongly the water reflects. 100% is real water: faint when you look straight down, a mirror at a low angle. Lower fades the reflection out; higher makes it mirror-like from every angle.', onInput: setEx('pudRefl') });
        slider(ws, { label: 'Damp edge', min: 0, max: 1, step: 0.01, value: ex.pudEdge, def: 0.5, fmt: fmt.pct, hint: 'How wide the darker, damp band round each puddle is.', onInput: setEx('pudEdge') });
        toggle(ws, { label: 'Mirror the surroundings', hint: 'Puddles mirror the building, people and objects standing by them, not only the sky. Draws the scene a second time at reduced size while such puddles are in view, so it costs some frame rate; it is left out on the Fast quality setting.', value: ex.mirror !== false, onChange: (v) => E((w) => { w.userData.ex = { ...exOf(w), mirror: v }; }) });
        const br = row(ws);
        button(br, { label: 'Another pattern', kind: 'sm', title: 'Moves the puddles to different spots', onClick: () => { E((w) => { w.userData.ex = { ...exOf(w), pudSeed: 1 + Math.floor(Math.random() * 9999) }; }); } });
        ws.append(h('small', { class: 'mat-note', text: 'With Rain on (Effects › Atmosphere & weather), raindrops ring the puddles.' }));
      }
    }

    // Glass
    if (glass) {
      const gl = this.sec(p, 'Glass', true, m.userData.fastGlass ? 'fast' : 'refractive');
      color(gl, { label: 'Tint', value: hex(m.attenuationColor), onInput: (v) => E((w) => { w.attenuationColor.set(v); if (!isFinite(w.attenuationDistance)) w.attenuationDistance = 0.5; }) });
      const ad = isFinite(m.attenuationDistance) ? m.attenuationDistance : 5;
      slider(gl, { label: 'Tint depth', min: log2(0.005), max: log2(5), step: 0.01, value: log2(Math.max(0.005, Math.min(5, ad))), fmt: (v) => len(pow2(v)), hint: 'Distance light travels before taking on the full tint. Shorter = stronger.', onInput: (v) => E((w) => { w.attenuationDistance = pow2(v); }) });
      slider(gl, { label: 'Index of refraction', min: 1, max: 2.5, step: 0.01, value: val('ior', 1.5), def: 1.52, fmt: fmt.n(2), hint: 'How mirror-like the pane is face-on: 1.5 clear glass, about 1.9 for reflective coated glazing. Every pane turns to a mirror at a low angle.', onInput: (v) => E((w) => { w.ior = v; }) });
      slider(gl, { label: 'Thickness', min: 0, max: 0.5, step: 0.001, value: val('thickness', 0), def: 0.012, fmt: len, onInput: (v) => E((w) => { w.thickness = v; }) });
      slider(gl, { label: 'Clearness', min: 0, max: 1, step: 0.01, value: R.transmission || 0, def: 1, fmt: fmt.pct, hint: 'How much shows through. 0 turns the glass back into a solid material.', onInput: (v) => E((w) => { w.transmission = v; w.userData.glass = v > 0.2; }, { shadows: true }), onChange: () => rr() });
      if (all) slider(gl, { label: 'Dispersion', min: 0, max: 5, step: 0.01, value: val('dispersion', 0), def: 0, fmt: fmt.n(2), hint: 'Rainbow fringing in thick refractive glass. Shows with Glass set to Refractive.', onInput: (v) => E((w) => { w.dispersion = v; }) });
      gl.append(h('small', { class: 'mat-note', text: m.userData.fastGlass ? 'Shown as fast glass: reflections that strengthen towards low angles, and tint, without bending the view. Switch Glass to Refractive under Scene to see refraction.' : 'Refractive glass re-renders the scene behind it, so it costs more to draw.' }));
    }

    // Texture placement
    if (TEX_KEYS.some((k) => m[k])) this.placementSection(p, m, U, meshes, P);

    // Sheen
    const shOn = val('sheen', 0) > 0;
    if (all || shOn || kind === 'fabric') {
      const sh = this.sec(p, 'Sheen', shOn, shOn ? 'on' : 'fabric');
      const shCol = m.sheenColor && m.sheenColor.getHex() !== 0 ? hex(m.sheenColor) : '#ffffff';
      slider(sh, { label: 'Amount', min: 0, max: 1, step: 0.01, value: val('sheen', 0), def: 0, fmt: fmt.pct, hint: 'Soft, bright rim at grazing angles, like velvet, wool and satin.', onInput: (v) => E((w) => { w.sheen = v; if (v > 0 && w.sheenColor.getHex() === 0) w.sheenColor.set(shCol); }), onChange: () => rr() });
      color(sh, { label: 'Sheen colour', value: shCol, onInput: (v) => E((w) => { w.sheenColor.set(v); if (!(w.sheen > 0)) w.sheen = 0.5; }), onChange: () => rr() });
      slider(sh, { label: 'Sheen roughness', min: 0.05, max: 1, step: 0.01, value: val('sheenRoughness', 1), def: 0.5, fmt: fmt.n(2), hint: 'Low = tight satin glint. High = soft velvet haze.', onInput: (v) => E((w) => { w.sheenRoughness = v; }) });
    }

    // Subsurface scattering
    const ssOn = ex.sss > 0 || ex.trans > 0;
    if (all || ssOn || kind === 'translucent' || kind === 'fabric') {
      const ss = this.sec(p, 'Subsurface scattering', ssOn, ssOn ? 'on' : 'translucency');
      slider(ss, { label: 'Subsurface', min: 0, max: 1, step: 0.01, value: ex.sss, def: 0, fmt: fmt.pct, hint: 'Light that enters the surface and spreads before leaving it: softer shading for marble, wax, skin, fabric.', onInput: setEx('sss') });
      color(ss, { label: 'Scatter colour', value: ex.sssColor, onInput: setEx('sssColor') });
      slider(ss, { label: 'Softness', min: 0, max: 1, step: 0.01, value: ex.soft, def: 0.5, fmt: fmt.n(2), hint: 'How far light wraps around into the shaded side.', onInput: setEx('soft') });
      slider(ss, { label: 'Translucency', min: 0, max: 2, step: 0.01, value: ex.trans, def: 0, fmt: fmt.pct, hint: 'Light shining through from behind: curtains, lampshades, leaves, backlit onyx.', onInput: setEx('trans') });
      slider(ss, { label: 'Thickness', min: log2(0.001), max: log2(0.5), step: 0.01, value: log2(Math.max(0.001, ex.thick)), def: log2(0.02), fmt: (v) => len(pow2(v)), hint: 'How far light travels inside. Thin materials let sunlight straight through; thick ones only soften the shadow edge.', onInput: (v) => setEx('thick')(+pow2(v).toFixed(4)) });
    }

    // Clearcoat
    const ccOn = val('clearcoat', 0) > 0;
    if (all || ccOn || kind === 'standard' || kind === 'metal') {
      const cc = this.sec(p, 'Clearcoat', ccOn, ccOn ? 'on' : 'lacquer');
      slider(cc, { label: 'Amount', min: 0, max: 1, step: 0.01, value: val('clearcoat', 0), def: 0, fmt: fmt.pct, hint: 'A clear varnish layer with its own reflection, over the base.', onInput: (v) => E((w) => { w.clearcoat = v; }) });
      slider(cc, { label: 'Coat roughness', min: 0, max: 1, step: 0.01, value: val('clearcoatRoughness', 0), def: 0, fmt: fmt.n(2), onInput: (v) => E((w) => { w.clearcoatRoughness = v; }) });
    }

    // Emission
    const emOn = m.emissive && m.emissive.getHex() !== 0 && val('emissiveIntensity', 0) > 0;
    if (all || emOn || m.emissiveMap || kind === 'light') {
      const em = this.sec(p, 'Emission', emOn, emOn ? 'on' : null);
      color(em, { label: 'Glow colour', value: emOn || m.emissiveMap ? hex(m.emissive) : '#fff1dc', onInput: (v) => E((w) => { w.emissive.set(v); if (!(w.emissiveIntensity > 0)) w.emissiveIntensity = 1; w.userData.baseEmissive = w.emissiveIntensity; }) });
      slider(em, { label: 'Strength', min: 0, max: 30, step: 0.1, value: val('emissiveIntensity', 0), def: 0, fmt: fmt.n(1), hint: 'Values above 1 bloom when bloom is on.', onInput: (v) => E((w) => { w.emissiveIntensity = v; w.userData.baseEmissive = v; if (v > 0 && w.emissive.getHex() === 0) w.emissive.set('#fff1dc'); }) });
      this.slot(em, m, 'emissiveMap', 'Glow map');
    }

    // Opacity and cut-outs (glass has its own section above)
    const cut = val('alphaTest', 0) > 0 || !!m.alphaMap;
    if (!glass) {
      const gs = this.sec(p, 'Opacity & cut-outs', R.opacity < 1 || cut, cut ? 'cut-out' : null);
      slider(gs, { label: 'Opacity', min: 0, max: 1, step: 0.01, value: R.opacity, def: 1, fmt: fmt.pct, onInput: (v) => E((w) => { w.opacity = v; const t = v < 1; if (w.transparent !== t) { w.transparent = t; w.needsUpdate = true; } }, { shadows: true }) });
      this.slot(gs, m, 'alphaMap', 'Opacity map', 'A grey picture: white is solid, black is open. For leaves, fences, perforated sheet.');
      slider(gs, { label: 'Cut-out threshold', min: 0, max: 0.95, step: 0.01, value: val('alphaTest', 0), def: 0, fmt: fmt.n(2), hint: 'Above 0, parts more see-through than this are cut away cleanly (using the opacity map, or the colour map\'s own transparency).', onInput: (v) => E((w) => { const was = w.alphaTest > 0; w.alphaTest = v; if (was !== v > 0) w.needsUpdate = true; }) });
    }

    // Everything else, on request.
    const more = h('div', { class: 'mat-more' });
    toggle(more, { label: 'Show every setting', hint: all ? 'Showing all controls for every kind of material.' : `Showing what a ${KINDS.find(([k]) => k === kind)[1].toLowerCase()} material needs.`, value: all, onChange: (v) => { this.showAll = v; rr(); } });
    p.append(more);
  }

  // Put the texture placement back to the one the model (or the library finish) came with.
  modelPlacement() {
    const w = this.sel; if (!w) return;
    if (!this.orig.has(w)) { toast('This material already has the texture placement that came with the model.'); return; }
    const meshes = this.meshesOf(w);
    const P = w.userData.preset && presetById[w.userData.preset];
    if (!P) { this.restoreGeometry(meshes); w.userData.boxUV = false; w.userData.uvm = uvMetres(meshes); }
    else if (P.set && !w.userData.boxUV) w.userData.uvm = uvMetres(meshes);
    w.userData.uv = { ...UV_DEF, tile: P && P.set ? P.tile : null };
    applyUV(w);
    this.v.requestRender(); this.hooks.persist(); this.hooks.refresh();
    toast(P ? `Placement is back to the ${P.name.toLowerCase()} finish's own.` : 'Texture placement is back to the one that came with the model. Reset at the top of the panel puts the whole material back.');
  }
  placementSection(p, m, U, meshes, P) {
    const tp = this.sec(p, 'Texture placement', true, m.userData.boxUV ? 'box UVs' : null);
    const uvm = this.uvm(m, meshes);
    const metric = U.tile > 0 && uvm > 0;
    const rr = () => this.hooks.refresh();
    const ref = TEX_KEYS.map((k) => m[k]).find(Boolean);
    const rx = ref?.userData.base?.rx ?? ref?.repeat.x ?? 1;
    if (uvm > 0) {
      segmented(tp, { label: 'Scale by', options: [['m', 'Real size'], ['r', 'Repeat']], value: metric ? 'm' : 'r', onChange: (v) => {
        this.edit((w) => {
          const t = TEX_KEYS.map((k) => w[k]).find(Boolean), wrx = t?.userData.base?.rx ?? t?.repeat.x ?? 1, u = uvOf(w), um = this.uvm(w);
          w.userData.uvm = um;
          // Keep the texture the size it is on screen: both modes end up with the same repeat.
          if (v === 'm' && !(u.tile > 0)) u.tile = +Math.min(20, Math.max(0.05, um / (wrx * u.s))).toFixed(3);
          if (v === 'r' && u.tile > 0) { u.s = +Math.min(64, Math.max(1 / 16, um / (wrx * u.tile))).toFixed(4); u.tile = null; }
          w.userData.uv = u; applyUV(w);
        });
        rr();
      } });
    } else {
      tp.append(h('p', { class: 'mat-meta', text: 'These objects have no usable texture coordinates, so the texture is placed in repeats. Box-map UVs below to work in metres instead.' }));
    }
    if (metric) {
      slider(tp, { label: 'Texture size', min: log2(0.05), max: log2(20), step: 0.005, value: log2(U.tile), def: P?.tile ? log2(P.tile) : undefined, fmt: (v) => `${pow2(v).toFixed(2)} m`, hint: 'Real-world width of one repeat of the texture.', onInput: (v) => this.placement({ tile: +pow2(v).toFixed(4) }), onChange: () => rr() });
    } else {
      const hint = uvm > 0 ? `One repeat is about ${(uvm / (rx * U.s)).toFixed(2)} m on this surface.` : 'Repeats per texture-coordinate unit.';
      slider(tp, { label: 'Repeat', min: -4, max: 6, step: 0.01, value: log2(U.s), def: 0, fmt: (v) => `× ${pow2(v) >= 10 ? pow2(v).toFixed(1) : pow2(v).toFixed(2)}`, hint, onInput: (v) => this.placement({ s: +pow2(v).toFixed(4) }), onChange: () => rr() });
    }
    slider(tp, { label: 'Stretch', min: -3, max: 3, step: 0.01, value: U.a, def: 0, fmt: (v) => (Math.abs(v) < 0.005 ? 'none' : v > 0 ? `${pow2(v).toFixed(2)}× wider` : `${pow2(-v).toFixed(2)}× taller`), onInput: (v) => this.placement({ a: v }) });
    const rot = slider(tp, { label: 'Rotation', min: -180, max: 180, step: 1, value: U.r, def: 0, fmt: fmt.deg, hint: 'Turns the texture on the surface, for example to run wood grain the other way.', onInput: (v) => this.placement({ r: v }) });
    const rq = row(tp);
    const turn = (d) => { let r = (uvOf(this.sel).r || 0) + d; r = ((r + 180) % 360 + 360) % 360 - 180; this.placement({ r }); rot.set(r); };
    button(rq, { label: '−90°', kind: 'sm', title: 'Rotate 90° anticlockwise', onClick: () => turn(-90) });
    button(rq, { label: '+90°', kind: 'sm', title: 'Rotate 90° clockwise', onClick: () => turn(90) });
    button(rq, { label: '180°', kind: 'sm', onClick: () => turn(180) });
    slider(tp, { label: 'Shift across', min: 0, max: 1, step: 0.005, value: ((U.ou % 1) + 1) % 1, def: 0, fmt: fmt.pct, hint: 'Slides the texture sideways by part of one repeat, to move a join off a corner.', onInput: (v) => this.placement({ ou: v }) });
    slider(tp, { label: 'Shift up', min: 0, max: 1, step: 0.005, value: ((U.ov % 1) + 1) % 1, def: 0, fmt: fmt.pct, onInput: (v) => this.placement({ ov: v }) });

    // Edge stitching: make the texture's own edges match so the tiling shows no grid of joins.
    const seam = typeof U.seam === 'string' ? U.seam : '';
    segmented(tp, { label: 'Stitch edges', options: [['', 'Off'], ['x', 'Across'], ['y', 'Up'], ['xy', 'Both']], value: seam,
      hint: 'Blends the texture’s opposite edges into each other so it tiles without a visible join. Use it on photographs and other textures that were not made to repeat.',
      onChange: (v) => { this.placement({ seam: v }); rr(); } });
    if (seam) {
      if (!U.mirror) {
        slider(tp, { label: 'Blend width', min: 0.02, max: 0.5, step: 0.01, value: Math.min(0.5, Math.max(0.02, U.seamW ?? 0.12)), def: 0.12, fmt: fmt.pct,
          hint: 'How much of the texture the two edges fade across. Narrow keeps detail but can leave a soft line; wide hides the join but doubles up large features.',
          onChange: (v) => this.placement({ seamW: +v.toFixed(3) }) });
      }
      toggle(tp, { label: 'Mirror the join', value: !!U.mirror,
        hint: 'Flips every other tile instead of fading, so the edges always meet exactly. Matches perfectly but the pattern looks symmetrical.',
        onChange: (v) => { this.placement({ mirror: v }); rr(); } });
    }
    if (m.map) {
      toggle(tp, { label: 'Even out shading', value: !!U.flat,
        hint: 'Lifts the dark side of the colour picture and holds back its bright side, so a photograph lit from one corner stops tiling as a grid of light and dark patches.',
        onChange: (v) => this.placement({ flat: v }) });
    }

    const ru = row(tp, 'fill');
    button(ru, { label: 'As the model came', ic: 'turnL', title: 'Put back the texture size, stretch, rotation, shift, stitching, shading and texture coordinates that came with the model. Use Reset at the top of the panel to put the whole material back.', onClick: () => this.modelPlacement() });
    if (m.userData.boxUV) button(ru, { label: 'Original UVs', ic: 'grid', title: 'Put back the texture coordinates that came with the model', onClick: () => this.restoreUVs() });
    else button(ru, { label: 'Box-map UVs', ic: 'grid', title: 'Replace texture coordinates with a projection from the surface direction, in metres. Use when textures look stretched or smeared.', onClick: () => this.boxMap() });
  }

  slot(parent, m, key, label, hint) {
    const tex = m[key];
    const el = h('div', { class: 'slot' });
    const thumb = tex ? textureThumb(tex, 40) : null;
    el.innerHTML = `<span class="sw-img" style="${thumb ? `background-image:url(${thumb})` : ''}">${thumb ? '' : '—'}</span><span class="t"></span>`;
    const up = (m.userData.custom || []).includes(key);
    const info = tex ? `${tex.image?.width || '?'} × ${tex.image?.height || '?'} px${up ? (this.idbFailed ? ' · uploaded, not kept after reload' : ' · uploaded') : ''}` : (hint || 'No texture');
    el.querySelector('.t').append(label, h('small', { text: info }));
    el.append(button(null, { label: tex ? 'Replace' : 'Add', kind: 'sm', title: `Choose an image for the ${label.toLowerCase()}`, onClick: () => this.pickTexture(key) }));
    if (tex) el.append(button(null, { ic: 'x', kind: 'sm icon ghost', title: 'Remove texture', onClick: () => this.removeTexture(key) }));
    parent.append(el);
  }
}
