// Splitting a surface off a mesh.
//
// Models arrive with whatever materials the modelling software assigned, and that is often one material for a
// whole building: an exporter with no material IDs set gives every wall, slab and soffit the same look, and
// from inside the viewer there is then no way to make one of them different. This module lets a click on a
// surface carve that surface out of its mesh and give it a material of its own, without touching the rest.
//
// Nothing here moves a vertex. A mesh's triangles are drawn through its index buffer, which may be split into
// groups, each group drawn with its own material. Splitting a surface off is therefore only a matter of
// re-ordering that index so the chosen triangles sit together, and adding a group that points at them. The
// positions, normals and UVs are untouched, so the split is exact and costs no memory beyond a second index.
import * as THREE from 'three';

const WELD = 1e4;            // positions snap to a tenth of a millimetre before faces are called neighbours
const MAX_FACES = 400000;    // past this a flood fill is slower than a click should ever be

export const SPREAD = [
  ['face', 'This triangle only'],
  ['flat', 'The flat surface'],
  ['smooth', 'Follow the curve'],
  ['connected', 'Everything joined to it'],
];

const faceCount = (geo) => ((geo.index ? geo.index.count : geo.attributes.position.count) / 3) | 0;

// Which material each triangle is drawn with. A geometry with no groups is all one material.
export function faceMats(geo) {
  const n = faceCount(geo), out = new Uint16Array(n);
  for (const g of geo.groups) {
    const a = Math.max(0, g.start / 3 | 0), b = Math.min(n, (g.start + g.count) / 3 | 0);
    for (let f = a; f < b; f++) out[f] = g.materialIndex || 0;
  }
  return out;
}

// Vertices that sit on the same point are one vertex for the purpose of "are these two triangles neighbours?".
// Exporters rarely weld, so without this a surface is a thousand unconnected triangles.
function weld(geo) {
  const p = geo.attributes.position, n = p.count, id = new Int32Array(n), seen = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(p.getX(i) * WELD)},${Math.round(p.getY(i) * WELD)},${Math.round(p.getZ(i) * WELD)}`;
    let v = seen.get(k); if (v === undefined) { v = seen.size; seen.set(k, v); }
    id[i] = v;
  }
  return { id, count: seen.size };
}

function normals(geo, idx, nFaces) {
  const p = geo.attributes.position, out = new Float32Array(nFaces * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  for (let f = 0; f < nFaces; f++) {
    a.fromBufferAttribute(p, idx[f * 3]); b.fromBufferAttribute(p, idx[f * 3 + 1]); c.fromBufferAttribute(p, idx[f * 3 + 2]);
    u.subVectors(b, a); v.subVectors(c, a); u.cross(v);
    const l = u.length() || 1;
    out[f * 3] = u.x / l; out[f * 3 + 1] = u.y / l; out[f * 3 + 2] = u.z / l;
  }
  return out;
}

const indexOf = (geo) => {
  if (geo.index) return geo.index.array;
  const n = geo.attributes.position.count, a = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
};

// The set of triangles a click means. It starts at the triangle under the cursor and spreads across shared
// edges as far as the chosen rule allows: not at all, while the surface stays flat, while it bends gently, or
// until the mesh runs out. It never crosses into another material, so splitting twice narrows rather than mixes.
export function surfaceFaces(geo, seed, { mode = 'flat', angle = 15 } = {}) {
  const nFaces = faceCount(geo);
  if (!(seed >= 0 && seed < nFaces)) return null;
  if (mode === 'face') return { faces: new Set([seed]), capped: false };
  if (nFaces > MAX_FACES) return { faces: new Set([seed]), capped: true };

  const idx = indexOf(geo), { id, count } = weld(geo), fm = faceMats(geo), seedMat = fm[seed];
  const nrm = normals(geo, idx, nFaces);
  // Every edge, as the pair of welded vertices at its ends, pointing at the triangles that use it.
  const edges = new Map();
  for (let f = 0; f < nFaces; f++) {
    if (fm[f] !== seedMat) continue;
    for (let e = 0; e < 3; e++) {
      const a = id[idx[f * 3 + e]], b = id[idx[f * 3 + (e + 1) % 3]];
      if (a === b) continue;
      const k = a < b ? a * count + b : b * count + a;
      const cur = edges.get(k);
      if (cur === undefined) edges.set(k, f); else if (typeof cur === 'number') edges.set(k, [cur, f]); else cur.push(f);
    }
  }
  const cosLimit = Math.cos(THREE.MathUtils.degToRad(angle));
  const sx = nrm[seed * 3], sy = nrm[seed * 3 + 1], sz = nrm[seed * 3 + 2];
  const faces = new Set([seed]), queue = [seed];
  while (queue.length) {
    const f = queue.pop();
    for (let e = 0; e < 3; e++) {
      const a = id[idx[f * 3 + e]], b = id[idx[f * 3 + (e + 1) % 3]];
      if (a === b) continue;
      const k = a < b ? a * count + b : b * count + a, hit = edges.get(k);
      if (hit === undefined) continue;
      const list = typeof hit === 'number' ? [hit] : hit;
      for (const g of list) {
        if (g === f || faces.has(g)) continue;
        if (mode !== 'connected') {
          // "Flat" measures every triangle against the one that was clicked, so it stops at the first bend.
          // "Follow the curve" measures against its neighbour, so it runs round a column or a curved roof.
          const ax = mode === 'flat' ? sx : nrm[f * 3], ay = mode === 'flat' ? sy : nrm[f * 3 + 1], az = mode === 'flat' ? sz : nrm[f * 3 + 2];
          if (ax * nrm[g * 3] + ay * nrm[g * 3 + 1] + az * nrm[g * 3 + 2] < cosLimit) continue;
        }
        faces.add(g); queue.push(g);
      }
    }
  }
  return { faces, capped: false };
}

// Re-order the index so each material's triangles are contiguous, and write the groups that point at them.
// This is the one operation underneath both splitting and merging back: change which material a triangle
// belongs to, then lay the index out to match.
export function applyFaceMats(mesh, fm, materials) {
  const geo = mesh.geometry, src = indexOf(geo), nFaces = fm.length;
  // A triangle must land in some group or it stops being drawn, so anything pointing past the end of the
  // material list is brought back to the first one.
  for (let f = 0; f < nFaces; f++) if (fm[f] >= materials.length) fm[f] = 0;
  const used = [];
  for (let i = 0; i < materials.length; i++) if (fm.includes(i)) used.push(i);
  if (!used.length) used.push(0);
  const Arr = geo.attributes.position.count > 65535 ? Uint32Array : Uint16Array;
  const out = new Arr(nFaces * 3);
  const groups = [];
  let at = 0;
  for (const mi of used) {
    const start = at;
    for (let f = 0; f < nFaces; f++) {
      if (fm[f] !== mi) continue;
      out[at] = src[f * 3]; out[at + 1] = src[f * 3 + 1]; out[at + 2] = src[f * 3 + 2];
      at += 3;
    }
    if (at > start) groups.push({ start, count: at - start, materialIndex: groups.length });
  }
  geo.setIndex(new THREE.BufferAttribute(out, 1));
  geo.clearGroups();
  const single = groups.length === 1;
  if (!single) for (const g of groups) geo.addGroup(g.start, g.count, g.materialIndex);
  // three-mesh-bvh indexes the triangles in the order the index lists them, so it has to be built again.
  if (geo.boundsTree) { geo.disposeBoundsTree(); geo.computeBoundsTree?.(); }
  const kept = used.map((i) => materials[i]);
  mesh.material = single ? kept[0] : kept;
  return kept;
}

// A geometry two meshes share cannot be split for one of them alone.
export function unshare(mesh, root) {
  let n = 0;
  root?.traverse((o) => { if (o.isMesh && o.geometry === mesh.geometry) n++; });
  if (n <= 1) return false;
  const g = mesh.geometry.clone();
  g.boundsTree = null;
  if (mesh.geometry.boundsTree) g.computeBoundsTree?.();
  mesh.geometry = g;
  return true;
}

// Where a triangle sits, in the mesh's own coordinates. Splitting re-orders the index, so a triangle's
// position in that index is no use for remembering which surface was split: its centre is.
export function faceCentroid(geo, f, out = new THREE.Vector3()) {
  const p = geo.attributes.position, idx = indexOf(geo);
  const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
  return out.set((p.getX(a) + p.getX(b) + p.getX(c)) / 3, (p.getY(a) + p.getY(b) + p.getY(c)) / 3, (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3);
}

// The triangle whose centre is nearest a remembered point, used to find a split again after a reload.
export function faceNear(geo, x, y, z) {
  const n = faceCount(geo), c = new THREE.Vector3();
  let best = -1, bd = Infinity;
  for (let f = 0; f < n; f++) {
    faceCentroid(geo, f, c);
    const d = (c.x - x) ** 2 + (c.y - y) ** 2 + (c.z - z) ** 2;
    if (d < bd) { bd = d; best = f; }
  }
  return bd < 1e-6 ? best : -1;
}
