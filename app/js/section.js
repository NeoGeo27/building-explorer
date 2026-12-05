// Section caps: where the cut plane passes through a solid part of the model, the opening is closed with a flat
// face in that part's own material, so walls, slabs and furniture read as solid instead of hollow shells.
//
// For every mesh the plane crosses, the triangles on the plane give short line segments. Segments are joined into
// closed outlines (across the mesh's materials), outlines inside others become holes, and the result is
// triangulated. What does not close within one mesh is tried again across all meshes (a wall built from separate
// faces), then joined regardless of face direction, then closed across short gaps (a wall without end faces).
// Single sheets with nothing to pair with stay open.
import * as THREE from 'three';

const TOL = 1.5e-3; // outline points closer than this are one point (unwelded corners, rounding)
const THIN = 0.75;  // m: outlines whose solid side is in doubt are filled only if they are this thin (walls, slabs, frames)
const SNAP = 0.05;  // m: outlines whose pieces miss each other by up to this much are joined as they stand
const GAP = 0.6;    // m: open outlines are closed across gaps up to this wide (walls drawn without end faces)

function area(l) { let a = 0; for (let i = 0, n = l.length; i < n; i++) { const p = l[i], q = l[(i + 1) % n]; a += p.x * q.y - q.x * p.y; } return a / 2; }
function girth(l) { let d = 0; for (let i = 0, n = l.length; i < n; i++) d += l[i].distanceTo(l[(i + 1) % n]); return d; }
function inside(p, l) {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const a = l[i], b = l[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
// Does the outline cross itself? Such outlines come from wrongly joined segments and would fill as stray triangles.
function crosses(l) {
  const n = l.length; if (n < 4 || n > 400) return false;
  const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < n; i++) {
    const a = l[i], b = l[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours share a point
      const c = l[j], d = l[(j + 1) % n];
      const s1 = side(a, b, c), s2 = side(a, b, d), s3 = side(c, d, a), s4 = side(c, d, b);
      if (((s1 > 1e-9 && s2 < -1e-9) || (s1 < -1e-9 && s2 > 1e-9)) && ((s3 > 1e-9 && s4 < -1e-9) || (s3 < -1e-9 && s4 > 1e-9))) return true;
    }
  }
  return false;
}

// Give every segment end a point number; ends within TOL of each other share one.
function weld(seg) {
  const n = seg.length / 2, id = new Int32Array(n), cells = new Map(), px = [], py = [];
  for (let i = 0; i < n; i++) {
    const x = seg[i * 2], y = seg[i * 2 + 1], cx = Math.floor(x / TOL), cy = Math.floor(y / TOL);
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++) for (let dy = -1; dy <= 1 && found < 0; dy++) {
      const list = cells.get((cx + dx + 4e6) * 8e6 + (cy + dy + 4e6));
      if (list) for (const k of list) if (Math.abs(px[k] - x) <= TOL && Math.abs(py[k] - y) <= TOL) { found = k; break; }
    }
    if (found < 0) { found = px.length; px.push(x); py.push(y); const key = (cx + 4e6) * 8e6 + (cy + 4e6), l = cells.get(key); if (l) l.push(found); else cells.set(key, [found]); }
    id[i] = found;
  }
  return { id, px, py };
}

// Segments [x0, y0, x1, y1, ...] each run with the solid on their left, so the outline of a solid comes out
// anticlockwise and a hole in it clockwise. Where several outlines meet in one point (solids that touch, many
// solids in one mesh), the walk takes the sharpest left turn, which keeps each outline to itself.
// Returns closed loops { pts, segs } and the segments that ended up in none.
function directedLoops(seg, W, list = null) {
  const n = seg.length / 4, from = new Map(), id = W.id;
  const all = list || Array.from({ length: n }, (_, i) => i);
  for (const i of all) { if (id[i * 2] === id[i * 2 + 1]) continue; const a = from.get(id[i * 2]); if (a) a.push(i); else from.set(id[i * 2], [i]); }
  const used = new Uint8Array(n), loops = [], rest = [];
  for (const s of all) {
    if (used[s] || id[s * 2] === id[s * 2 + 1]) continue;
    const walk = [s], start = id[s * 2]; let cur = s, closed = false;
    used[s] = 1;
    for (let guard = 0; guard < n + 2; guard++) {
      const at = id[cur * 2 + 1];
      if (at === start) { closed = true; break; }
      const cand = (from.get(at) || []).filter((i) => !used[i]);
      if (!cand.length) break;
      let next = cand[0];
      if (cand.length > 1) {
        const dx = seg[cur * 4 + 2] - seg[cur * 4], dy = seg[cur * 4 + 3] - seg[cur * 4 + 1]; let best = -Infinity;
        for (const i of cand) {
          const ex = seg[i * 4 + 2] - seg[i * 4], ey = seg[i * 4 + 3] - seg[i * 4 + 1], cr = dx * ey - dy * ex, dt = dx * ex + dy * ey;
          // Straight back the way it came (another solid's edge along the same line) is the last choice.
          const turn = dt < 0 && Math.abs(cr) < 1e-9 * (Math.abs(dt) + 1e-12) ? -4 : Math.atan2(cr, dt);
          if (turn > best) { best = turn; next = i; }
        }
      }
      used[next] = 1; cur = next; walk.push(next);
    }
    const pts = walk.map((i) => new THREE.Vector2(W.px[id[i * 2]], W.py[id[i * 2]]));
    const a = closed && pts.length >= 3 ? Math.abs(area(pts)) : 0;
    if (a > 1e-6 && !crosses(pts)) loops.push({ pts, segs: walk });
    else if (!(closed && pts.length >= 3)) {
      // A walk that went nowhere gives back what it borrowed: only its first segment is set aside, so the order
      // the segments come in (which merging and the picking tree change) cannot cost another outline its pieces.
      for (let k = 1; k < walk.length; k++) used[walk[k]] = 0;
      rest.push(s);
    } // closed slivers are dropped
  }
  return { loops, rest };
}

// Parts of one solid that do not quite meet (the top, sides and bottom of a ground block exported as separate
// pieces): every outline end with nothing leading on from it is tied to the nearest outline start within SNAP.
function snapEnds(seg, W, list) {
  const id = W.id, bal = new Map();
  for (const i of list) { const a = id[i * 2], b = id[i * 2 + 1]; if (a === b) continue; bal.set(a, (bal.get(a) || 0) + 1); bal.set(b, (bal.get(b) || 0) - 1); }
  const starts = [], ends = [];
  for (const [k, v] of bal) { if (v > 0) starts.push(k); else if (v < 0) ends.push(k); }
  if (!starts.length || !ends.length || starts.length * ends.length > 4e6) return false;
  const pairs = [];
  for (const e of ends) for (const st of starts) { const d = Math.hypot(W.px[e] - W.px[st], W.py[e] - W.py[st]); if (d <= SNAP) pairs.push([d, e, st]); }
  if (!pairs.length) return false;
  pairs.sort((p, q) => p[0] - q[0]);
  const to = new Map(), taken = new Set();
  for (const [, e, st] of pairs) if (!to.has(st) && !taken.has(e)) { to.set(st, e); taken.add(e); }
  for (const i of list) { const a = to.get(id[i * 2]); if (a !== undefined) id[i * 2] = a; }
  return true;
}

// Segments whose direction cannot be trusted (faces wound the wrong way round, sheets without thickness): joined
// end to end. Gives the closed outlines, and the open runs between loose ends.
function looseChains(seg, W, list) {
  const id = W.id, at = new Map();
  const put = (k, i) => { const a = at.get(k); if (a) a.push(i); else at.set(k, [i]); };
  // A face and its twin (the two sides of a sheet) give the same segment twice: keep one.
  const seen = new Set(), edges = [];
  for (const i of list) { const a = id[i * 2], b = id[i * 2 + 1]; if (a === b) continue; const k = a < b ? a * 4194304 + b : b * 4194304 + a; if (seen.has(k)) continue; seen.add(k); edges.push(i); put(a, i); put(b, i); }
  const used = new Set(), loops = [], chains = [];
  const run = (node, first) => { // follow from a node along an edge until a node that is not a plain pass-through
    const nodes = [node], segs = []; let cur = first, here = node;
    for (;;) {
      used.add(cur); segs.push(cur);
      here = id[cur * 2] === here ? id[cur * 2 + 1] : id[cur * 2]; nodes.push(here);
      const arr = at.get(here);
      if (arr.length !== 2 || here === node) break;
      const next = arr[0] === cur ? arr[1] : arr[0];
      if (used.has(next)) break;
      cur = next;
    }
    return { nodes, segs };
  };
  for (const [node, arr] of at) {
    if (arr.length === 2) continue;
    for (const e of arr) {
      if (used.has(e)) continue;
      const c = run(node, e), end = c.nodes[c.nodes.length - 1];
      if (arr.length === 1 && at.get(end).length === 1 && end !== node) chains.push(c); // loose at both ends
    }
  }
  for (const e of edges) { // what is left are plain rings
    if (used.has(e)) continue;
    const c = run(id[e * 2], e);
    if (c.nodes[c.nodes.length - 1] !== c.nodes[0]) continue;
    c.nodes.pop();
    const pts = c.nodes.map((k) => new THREE.Vector2(W.px[k], W.py[k]));
    if (pts.length >= 3 && Math.abs(area(pts)) > 1e-6 && !crosses(pts)) loops.push({ pts: area(pts) > 0 ? pts : pts.reverse(), segs: c.segs });
  }
  return { loops, chains };
}

// Close open runs across short gaps: each loose end is tied to the nearest other loose end within GAP. A wall
// drawn as two faces without ends becomes a closed strip.
function bridge(chains, W) {
  const ends = [];
  chains.forEach((c, ci) => { ends.push({ ci, k: c.nodes[0], head: true, to: -1 }, { ci, k: c.nodes[c.nodes.length - 1], head: false, to: -1 }); });
  const pairs = [];
  for (let a = 0; a < ends.length; a++) for (let b = a + 1; b < ends.length; b++) {
    const d = Math.hypot(W.px[ends[a].k] - W.px[ends[b].k], W.py[ends[a].k] - W.py[ends[b].k]);
    if (d <= GAP) pairs.push([d, a, b]);
  }
  pairs.sort((p, q) => p[0] - q[0]);
  for (const [, a, b] of pairs) if (ends[a].to < 0 && ends[b].to < 0) { ends[a].to = b; ends[b].to = a; }
  const done = new Uint8Array(chains.length), loops = [];
  for (let s = 0; s < chains.length; s++) {
    if (done[s]) continue;
    const pts = [], segs = []; let ci = s, enter = true, ok = true, gaps = 0; // enter: walking the chain head to tail
    for (let guard = 0; guard <= chains.length; guard++) {
      if (done[ci]) { ok = ci === s && guard > 0; break; }
      done[ci] = 1;
      const c = chains[ci], nodes = enter ? c.nodes : [...c.nodes].reverse();
      for (const k of nodes) pts.push(new THREE.Vector2(W.px[k], W.py[k]));
      segs.push(...c.segs);
      const out = ends[ci * 2 + (enter ? 1 : 0)];
      if (out.to < 0) { ok = false; break; }
      const inn = ends[out.to];
      gaps += Math.hypot(W.px[out.k] - W.px[inn.k], W.py[out.k] - W.py[inn.k]);
      ci = inn.ci; enter = inn.head;
      if (ci === s) { ok = enter; break; }
    }
    if (!ok || pts.length < 3) continue;
    const a = area(pts);
    if (Math.abs(a) < 1e-4 || crosses(pts) || gaps > 0.4 * girth(pts)) continue; // mostly gap: not one thing
    loops.push({ pts: a > 0 ? pts : pts.reverse(), segs });
  }
  return loops;
}

// Triangulate outlines into flat 2D triangle coordinates, per material (the one most of the outline is made of).
// Anticlockwise outlines are solids and clockwise ones holes in the smallest solid around them. A clockwise
// outline with no solid around it is a part modelled inside out, or a shell seen from inside (a room): it is
// filled only when thin. With `unsure` every outline is treated that way.
function fill(loops, seg, mats, emit, unsure = false) {
  if (!loops.length) return;
  const solids = [], holes = [];
  let total = 0;
  for (const l of loops) { l.a = area(l.pts); total += l.a; }
  const flip = !unsure && total < 0; // the whole part is inside out
  for (const l of loops) {
    if (flip) { l.pts.reverse(); l.a = -l.a; }
    (l.a > 0 ? solids : holes).push({ l, a: Math.abs(l.a), holes: [], doubt: unsure || flip });
  }
  solids.sort((a, b) => a.a - b.a);
  for (const h of holes) {
    const s = solids.find((f) => f.a > h.a && inside(h.l.pts[0], f.l.pts));
    if (s) s.holes.push(h.l.pts); else { h.l.pts.reverse(); h.doubt = true; solids.push(h); }
  }
  for (const f of solids) {
    if (f.doubt) { // thickness: area over half the outline length
      let net = f.a, len = girth(f.l.pts);
      for (const h of f.holes) { net -= Math.abs(area(h)); len += girth(h); }
      if (2 * net / len > THIN) continue;
    }
    // The material most of the outline runs along.
    const by = new Map(); let m = null, best = -1;
    for (const i of f.l.segs) { const k = mats[i]; const d = (by.get(k) || 0) + Math.hypot(seg[i * 4 + 2] - seg[i * 4], seg[i * 4 + 3] - seg[i * 4 + 1]); by.set(k, d); if (d > best) { best = d; m = k; } }
    if (!m) continue;
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(f.l.pts, f.holes); } catch (e) { continue; }
    const all = f.holes.length ? f.l.pts.concat(...f.holes) : f.l.pts, out = emit(m);
    for (const t of tris) {
      const [p, q, r] = [all[t[0]], all[t[1]], all[t[2]]];
      const ccw = (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y) > 0;
      for (const i of ccw ? t : [t[0], t[2], t[1]]) out.push(all[i].x, all[i].y);
    }
  }
}

export class SectionCaps {
  constructor(viewer) {
    this.v = viewer;
    this.group = new THREE.Group(); this.group.name = '__caps';
    viewer.scene.add(this.group);
    this.mats = new Map();
    this.hatch = { value: 0 }; // 1: cut faces are cross-hatched; 0: plain
  }

  clear() {
    for (const c of [...this.group.children]) { this.group.remove(c); c.geometry.dispose(); }
    for (const m of this.mats.values()) m.dispose();
    this.mats.clear();
  }

  capMaterial(src) {
    let m = this.mats.get(src);
    if (m) return m;
    m = src.clone();
    m.clippingPlanes = null; m.side = THREE.DoubleSide; m.normalMap = null; m.bumpMap = null; m.displacementMap = null; m.aoMap = null;
    m.alphaMap = null; m.alphaTest = 0; m.wireframe = false; m.flatShading = false;
    if (m.isMeshPhysicalMaterial) { m.anisotropy = 0; m.thickness = 0; }
    m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -1;
    m.userData = { ...src.userData, cap: true };
    // Cross-hatching, the drawing convention for cut material: two sets of diagonal lines in the plane of the cut,
    // darker than the face (lighter on dark materials). The spacing doubles as the view moves away, so the lines
    // stay readable instead of closing up.
    const hatch = this.hatch;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.capHatch = hatch;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 capUV;\nvarying vec2 vCapUV;').replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvCapUV = capUV;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vCapUV;
uniform float capHatch;
float capLines( float d ) {
	float fw = max( fwidth( d ), 1e-5 );
	float s = 0.08 * exp2( max( 0.0, ceil( log2( fw * 9.0 / 0.08 ) ) ) ); // at least 9 pixels apart
	float k = abs( fract( d / s ) - 0.5 ) * s;
	return 1.0 - smoothstep( 0.0, fw * 1.2, k - max( 0.004, fw * 0.35 ) );
}`).replace('#include <opaque_fragment>', `#include <opaque_fragment>
	if ( capHatch > 0.0 ) {
		float capL = max( capLines( ( vCapUV.x + vCapUV.y ) * 0.70710678 ), capLines( ( vCapUV.x - vCapUV.y ) * 0.70710678 ) );
		float capY = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
		vec3 capInk = capY > 0.12 ? gl_FragColor.rgb * 0.22 : gl_FragColor.rgb + vec3( 0.35 );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, capInk, capL * 0.85 * capHatch );
	}`);
    };
    m.customProgramCacheKey = () => '3dbld-cap';
    this.mats.set(src, m);
    return m;
  }

  // plane: THREE.Plane in world space, at any angle (it keeps the side its normal points to).
  build(plane) {
    this.clear();
    const v = this.v; if (!v.model) return 0;
    // Two directions that span the plane, and a point on it: outlines are worked out in these 2D coordinates.
    const N = plane.normal, U = new THREE.Vector3().crossVectors(Math.abs(N.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), N).normalize();
    const W = new THREE.Vector3().crossVectors(N, U).normalize(), O = N.clone().multiplyScalar(-plane.constant);
    const byMat = new Map(), emit = (m) => { let out = byMat.get(m); if (!out) byMat.set(m, (out = [])); return out; };
    const loose = [], looseMat = []; // segments that closed nowhere within their own mesh
    const byOwner = new Map(); // ...first gathered by the object they belong to (a wall whose faces are separate meshes)
    const box = new THREE.Box3(), inv = new THREE.Matrix4(), local = new THREE.Plane(), nm = new THREE.Matrix3();
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), P = new THREE.Vector3(), Qv = new THREE.Vector3();
    const Aw = new THREE.Vector3(), Bw = new THREE.Vector3(), Cw = new THREE.Vector3();
    let budget = 400000; // crossing triangles in total; beyond this the cut is too dense to cap interactively
    v.model.traverse((o) => {
      if (budget <= 0 || !o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.userData.noSection || o.name.startsWith('__') || !v.visibleChain(o)) return;
      const g = o.geometry, pos = g.attributes.position; if (!pos) return;
      if (!g.boundingBox) g.computeBoundingBox();
      box.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
      if (!plane.intersectsBox(box)) return;
      inv.copy(o.matrixWorld).invert();
      const mirror = o.matrixWorld.determinant() < 0 ? -1 : 1; // a mirrored part shows its faces the other way round
      local.copy(plane).applyMatrix4(inv, nm.getNormalMatrix(inv));
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const groups = mats.length > 1 ? g.groups : null;
      const index = g.index, parts = g.sectionParts || null, byPart = new Map();
      let segs = [], segMat = [];
      const solid = mats.map((m) => !!m && m.visible !== false && !m.transparent && !(m.transmission > 0) && !m.userData.glass); // glass and water stay open
      const tri = (i) => {
        const a = index ? index.getX(i * 3) : i * 3, b = index ? index.getX(i * 3 + 1) : i * 3 + 1, c = index ? index.getX(i * 3 + 2) : i * 3 + 2;
        A.fromBufferAttribute(pos, a); B.fromBufferAttribute(pos, b); C.fromBufferAttribute(pos, c);
        const da = local.distanceToPoint(A) >= 0, db = local.distanceToPoint(B) >= 0, dc = local.distanceToPoint(C) >= 0;
        if (da === db && db === dc) return;
        let mi = 0;
        if (groups) { const k = i * 3; mi = -1; for (const gr of groups) if (k >= gr.start && k < gr.start + gr.count) { mi = gr.materialIndex; break; } if (mi < 0 || !mats[mi]) return; }
        if (!solid[mi]) return;
        // The two edges that cross the plane.
        const e = [];
        if (da !== db) e.push(A, B); if (db !== dc) e.push(B, C); if (dc !== da) e.push(C, A);
        if (parts) { // a merged mesh: the segment goes with the part this triangle came from
          let lo = 0, hi = parts.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (parts[m] > a) hi = m; else lo = m + 1; } // by its first vertex
          let pg = byPart.get(lo); if (!pg) byPart.set(lo, (pg = { segs: [], segMat: [] }));
          segs = pg.segs; segMat = pg.segMat;
        }
        const out = segs, cc = [0, 0, 0, 0];
        segMat.push(mats[mi]);
        for (let k = 0; k < 4; k += 2) {
          const p = e[k], q = e[k + 1];
          const dp = local.distanceToPoint(p), dq = local.distanceToPoint(q), t = dp / (dp - dq);
          P.copy(p).lerp(q, t).applyMatrix4(o.matrixWorld);
          cc[k] = P.dot(U); cc[k + 1] = P.dot(W);
        }
        // Direct the segment so the face's outside is on its right (the solid on its left).
        Aw.copy(A).applyMatrix4(o.matrixWorld); Bw.copy(B).applyMatrix4(o.matrixWorld); Cw.copy(C).applyMatrix4(o.matrixWorld);
        Qv.crossVectors(Bw.sub(Aw), Cw.sub(Aw));
        const ox = Qv.dot(U), oy = Qv.dot(W);
        if (((cc[3] - cc[1]) * ox - (cc[2] - cc[0]) * oy) * mirror < 0) out.push(cc[2], cc[3], cc[0], cc[1]); else out.push(cc[0], cc[1], cc[2], cc[3]);
        budget--;
      };
      if (g.boundsTree) {
        g.boundsTree.shapecast({
          intersectsBounds: (bx) => local.intersectsBox(bx),
          intersectsTriangle: (t, i) => { if (budget > 0) tri(i); return false; },
        });
      } else {
        const n = (index ? index.count : pos.count) / 3;
        for (let i = 0; i < n && budget > 0; i++) tri(i);
      }
      const owners = g.sectionOwners || null;
      const close = (segs, segMat, owner) => {
        let ob = byOwner.get(owner); if (!ob) byOwner.set(owner, (ob = { segs: [], mats: [] }));
        if (segs.length < 12) { for (let i = 0; i < segMat.length; i++) { ob.segs.push(segs[i * 4], segs[i * 4 + 1], segs[i * 4 + 2], segs[i * 4 + 3]); ob.mats.push(segMat[i]); } return; }
        const r = directedLoops(segs, weld(segs));
        fill(r.loops, segs, segMat, emit);
        for (const i of r.rest) { ob.segs.push(segs[i * 4], segs[i * 4 + 1], segs[i * 4 + 2], segs[i * 4 + 3]); ob.mats.push(segMat[i]); }
      };
      if (parts) for (const [k, pg] of byPart) close(pg.segs, pg.segMat, owners ? owners[k] : o.uuid);
      else close(segs, segMat, o.parent?.uuid || o.uuid);
    });
    // Pieces of one object closed together; what still does not close goes on to the whole-model pass.
    for (const ob of byOwner.values()) {
      let rest = null;
      if (ob.segs.length >= 12) { const r = directedLoops(ob.segs, weld(ob.segs)); fill(r.loops, ob.segs, ob.mats, emit); rest = r.rest; }
      if (rest) for (const i of rest) { loose.push(ob.segs[i * 4], ob.segs[i * 4 + 1], ob.segs[i * 4 + 2], ob.segs[i * 4 + 3]); looseMat.push(ob.mats[i]); }
      else for (let i = 0; i < ob.mats.length; i++) { loose.push(ob.segs[i * 4], ob.segs[i * 4 + 1], ob.segs[i * 4 + 2], ob.segs[i * 4 + 3]); looseMat.push(ob.mats[i]); }
    }
    if (loose.length >= 12) {
      const Wd = weld(loose), r = directedLoops(loose, Wd);
      fill(r.loops, loose, looseMat, emit);
      let rest = r.rest;
      if (rest.length && snapEnds(loose, Wd, rest)) { const r2 = directedLoops(loose, Wd, rest); fill(r2.loops, loose, looseMat, emit); rest = r2.rest; }
      const c = looseChains(loose, Wd, rest);
      fill(c.loops, loose, looseMat, emit, true);
      if (c.chains.length && c.chains.length <= 1500) fill(bridge(c.chains, Wd), loose, looseMat, emit, true);
    }
    let count = 0;
    const nrm = plane.normal.clone().negate();
    // Triangles are wound to face the removed side (the side they are seen from).
    const flipW = new THREE.Vector3().crossVectors(U, W).dot(nrm) < 0;
    for (const [src, flat] of byMat) {
      if (!flat.length) continue;
      const n = flat.length / 2, p = new Float32Array(n * 3), nn = new Float32Array(n * 3), uv = new Float32Array(n * 2);
      const k = src.userData.uvm > 0 ? 1 / src.userData.uvm : 1;
      if (flipW) for (let i = 0; i < n; i += 3) { const x = flat[i * 2 + 2], y = flat[i * 2 + 3]; flat[i * 2 + 2] = flat[i * 2 + 4]; flat[i * 2 + 3] = flat[i * 2 + 5]; flat[i * 2 + 4] = x; flat[i * 2 + 5] = y; }
      for (let i = 0; i < n; i++) {
        Qv.copy(O).addScaledVector(U, flat[i * 2]).addScaledVector(W, flat[i * 2 + 1]);
        p[i * 3] = Qv.x; p[i * 3 + 1] = Qv.y; p[i * 3 + 2] = Qv.z;
        nn[i * 3] = nrm.x; nn[i * 3 + 1] = nrm.y; nn[i * 3 + 2] = nrm.z;
        uv[i * 2] = flat[i * 2] * k; uv[i * 2 + 1] = flat[i * 2 + 1] * k;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('capUV', new THREE.BufferAttribute(Float32Array.from(flat), 2)); // metres in the plane of the cut, for the hatching
      const mesh = new THREE.Mesh(g, this.capMaterial(src));
      // Left raycastable so the measurer can land on a cut face. Nothing else reaches these: they hang off the
      // scene, and every other pick walks the model instead.
      mesh.name = '__cap'; mesh.receiveShadow = true; mesh.castShadow = false;
      mesh.userData.noSection = true;
      this.group.add(mesh); count++;
    }
    return count;
  }
}
