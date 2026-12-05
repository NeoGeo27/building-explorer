// Draw-call reduction: merge static meshes that share a material (per group), keeping materials editable.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FLAGS = ['isGround', 'landscape', 'noSection', 'noCollide', 'demo', 'noShadowBounds', 'plant'];

// How deep merging may keep the file's own groups. Every level kept costs draw calls, because parts can then
// only be merged with their neighbours in the same group; every level given up flattens the Outliner. The
// answer depends on the file, so it is measured rather than guessed: keep the deepest structure that still
// fits a draw-call budget.
function keepDepth(meshes, budget) {
  let best = 0;
  for (let d = 1; d <= 8; d++) {
    const seen = new Set();
    for (const [o, p] of meshes) seen.add((p[d - 1] !== undefined ? p.slice(0, d).join('/') : p.join('/')) + '|' + o.material.uuid);
    if (seen.size > budget) break;
    best = d;
  }
  return best;
}

// flat: true — merge only by material inside each top-level group (phone lite). Keeps far fewer draw calls;
// the Outliner loses nested part structure for merged chunks.
export function mergeStatic(root, { minCount = 2, flat = false } = {}) {
  root.updateMatrixWorld(true);
  // Merge inside each top-level group so the outliner keeps meaningful parts.
  let content = root;
  while (content.children.length === 1 && !content.children[0].isMesh) content = content.children[0];
  const groups = content.children.filter((c) => !c.isMesh && !c.isLight);
  const looseMeshes = content.children.some((c) => c.isMesh);
  const targets = looseMeshes ? [content] : groups;
  let before = 0, after = 0;
  const inv = new THREE.Matrix4(), m = new THREE.Matrix4();
  // Everything that may be merged, with the chain of groups it sits under. Both the depth decision and the
  // bucketing are made from this, so the file is walked once.
  const eligible = [];
  for (const g of targets) {
    g.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || !o.geometry?.attributes?.position) return;
      if (!o.visible || o.userData.openingHidden) return; // split originals stay put; only live meshes merge
      if (Object.keys(o.geometry.morphAttributes || {}).length) return;
      if (o.userData.dmgCar || o.userData.dmgFig || o.userData.opening) return; // vehicles and figures stay separate so they can break; doors and windows so they can open (plants merge among themselves, flag kept)
      if (g === content && o.parent !== content) return;
      const chain = [];
      for (let x = o.parent; x && x !== g; x = x.parent) chain.push(x);
      chain.reverse();
      eligible.push([o, g, chain]);
      before++;
    });
  }
  const mats = new Set(eligible.map(([o]) => o.material.uuid));
  const depth = flat ? 0 : keepDepth(eligible.map(([o, g, c]) => [o, c.map((x) => x.uuid)]), Math.max(220, mats.size * 3));
  // Where a merged mesh goes: the group its parts shared, as deep as the budget allows (or the top group when flat).
  const hostOf = (g, chain) => (depth && chain.length ? chain[Math.min(depth, chain.length) - 1] : g);

  for (const g of targets) {
    const buckets = new Map();
    for (const [o, og, chain] of eligible) {
      if (og !== g) continue;
      const host = hostOf(g, chain);
      const flags = FLAGS.map((f) => (o.userData[f] ? 1 : 0)).join('');
      const key = `${host.uuid}|${o.material.uuid}|${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}|${flags}|${o.geometry.index ? 'i' : 'n'}`;
      if (!buckets.has(key)) buckets.set(key, { host, list: [] });
      buckets.get(key).list.push(o);
    }
    inv.copy(g.matrixWorld).invert();
    for (const { host, list } of buckets.values()) {
      if (list.length < minCount) { after += list.length; continue; }
      const geos = [];
      for (const o of list) {
        let geo = o.geometry.clone();
        for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
        if (!geo.attributes.normal) geo.computeVertexNormals();
        if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
        geo.morphAttributes = {};
        geo.clearGroups();
        m.multiplyMatrices(inv, o.matrixWorld);
        geo.applyMatrix4(m);
        if (m.determinant() < 0 && geo.index) { const idx = geo.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } }
        geos.push(geo);
      }
      const merged = mergeGeometries(geos, false);
      // Where each original part's vertices end: the section cut closes each part's outline on its own (walls
      // that butt into each other would otherwise run their outlines together). Vertices, not triangles, because
      // the picking tree built later reorders the triangles but leaves the vertices where they are.
      if (merged) { let v = 0; merged.sectionParts = Uint32Array.from(geos, (x) => (v += x.attributes.position.count)); merged.sectionOwners = list.map((o) => o.parent?.uuid || ''); }
      // sectionOwners: the object each part belonged to, so pieces of one wall split by material can be joined
      // first. Kept off userData so exports and saved projects don't carry them.
      geos.forEach((x) => x.dispose());
      if (!merged) { after += list.length; continue; }
      const first = list[0];
      const mesh = new THREE.Mesh(merged, first.material);
      mesh.name = first.material.name || first.name || 'Merged';
      if (list.length > 1) mesh.userData.parts = list.length;
      mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow;
      for (const f of FLAGS) if (first.userData[f]) mesh.userData[f] = first.userData[f];
      for (const o of list) { o.parent.remove(o); o.geometry.dispose(); }
      // Back into the group its parts came from, so the Outliner can still show the file's own structure.
      host.add(mesh);
      if (host !== g) { const im = new THREE.Matrix4().copy(host.matrixWorld).invert().multiply(g.matrixWorld); merged.applyMatrix4(im); }
      after++;
    }
  }
  // Drop containers the merge emptied. Exporters write these as plain Object3Ds as often as Groups, and an
  // empty parent leaves an empty one above it, so this runs until nothing more falls away.
  for (let pass = 0; pass < 8; pass++) {
    const empties = [];
    root.traverse((o) => {
      if (o === root || o.children.length || o.isMesh || o.isLight || o.isCamera || o.isBone) return;
      if (o.isGroup || o.type === 'Object3D') empties.push(o);
    });
    if (!empties.length) break;
    for (const e of empties) e.parent?.remove(e);
  }
  return { before, after, depth };
}
