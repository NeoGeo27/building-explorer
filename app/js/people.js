// People in the model that walk about.
// Every standing person figure the damage system found (by name, or picked with "Pick a figure") is fitted with a
// skeleton worked out from its own shape: which way it faces (toes reach forward), where the legs part, where the
// arms leave the body, and the usual proportions for the joints. Its surface is weighted to those bones, and it is
// drawn as a skinned copy that the shared avatar animation (Rig) walks. The original stays in the model, unseen,
// so exports and the outliner are unchanged.
// Walkers stroll a few metres around where they were placed, check the way with rays (walls, glass, steps, drops)
// before setting off, keep clear of each other and of you, flinch and run when shot, and can be blown apart like
// any figure.
import * as THREE from 'three';
import { storeKey, lsGet, lsSet } from './storage.js';
import { anySeen } from './seen.js';
import { isPlantHit } from './damage.js';
const _pn = new THREE.Vector3();
import { Rig, blobShadow } from './avatar.js';

const HIDE = 31; // layer for originals while their walking copies stand in (cameras and rays only see layer 0)
const MAX_WALKERS = 24, MAX_WALKERS_PHONE = 4, ROAM = 3.5, FAR = 8;
const rand = (a, b) => a + Math.random() * (b - a);
const smooth = (a, b, x) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DOWN = new THREE.Vector3(0, -1, 0), UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _ray = new THREE.Ray();
export const STILL = { flat: 'flat cut-out', seated: 'seated or bent over', pose: 'posed', arms: 'arms raised', size: 'too small or too tall', animated: 'already animated', shape: 'too little geometry' };

// ---------- Fitting ----------
// Points spread evenly over the surface (by area), so a long thin triangle counts as much as many small ones.
function sampleSurface(meshes, n) {
  const parts = []; let total = 0;
  for (const m of meshes) {
    const g = m.geometry, P = g?.attributes?.position; if (!P) continue;
    m.updateWorldMatrix(true, false);
    const W = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { _v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); W[i * 3] = _v.x; W[i * 3 + 1] = _v.y; W[i * 3 + 2] = _v.z; }
    const I = g.index, nT = Math.floor((I ? I.count : P.count) / 3), cum = new Float64Array(nT);
    const ix = (t, k) => (I ? I.getX(t * 3 + k) : t * 3 + k);
    let s = 0;
    for (let t = 0; t < nT; t++) {
      const a = ix(t, 0) * 3, b = ix(t, 1) * 3, c = ix(t, 2) * 3;
      _a.set(W[b] - W[a], W[b + 1] - W[a + 1], W[b + 2] - W[a + 2]); _b.set(W[c] - W[a], W[c + 1] - W[a + 1], W[c + 2] - W[a + 2]);
      s += _a.cross(_b).length() / 2; cum[t] = s;
    }
    if (s > 0) { parts.push({ W, cum, ix, area: s }); total += s; }
  }
  const out = [];
  for (const p of parts) {
    const k = Math.max(1, Math.round(n * p.area / total));
    for (let j = 0; j < k; j++) {
      const r = Math.random() * p.area; let lo = 0, hi = p.cum.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (p.cum[mid] < r) lo = mid + 1; else hi = mid; }
      const a = p.ix(lo, 0) * 3, b = p.ix(lo, 1) * 3, c = p.ix(lo, 2) * 3, W = p.W;
      let u = Math.random(), v = Math.random(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      for (let q = 0; q < 3; q++) out.push(W[a + q] + (W[b + q] - W[a + q]) * u + (W[c + q] - W[a + q]) * v);
    }
  }
  return new Float32Array(out);
}

// Works out the skeleton for a figure, in its own frame: x to its right, y up, z behind it, the origin between the
// feet on the floor, lengths as fractions of its height. Returns { why } when it should stay still.
export function fitFigure(meshes, box) {
  if (meshes.some((m) => m.isSkinnedMesh || m.isInstancedMesh)) return { why: 'animated' };
  const h = box.max.y - box.min.y, base = box.min.y;
  if (h < 0.75 || h > 2.5) return { why: 'size' };
  const S = sampleSurface(meshes, 30000), N = S.length / 3;
  if (N < 400) return { why: 'shape' };
  const yN = new Float32Array(N); for (let i = 0; i < N; i++) yN[i] = (S[i * 3 + 1] - base) / h;
  // Which way is across the shoulders: the long horizontal axis of the shoulder band (or the hips, if the arms blur it).
  const pca = (lo, hi) => {
    let n = 0, mx = 0, mz = 0;
    for (let i = 0; i < N; i++) if (yN[i] >= lo && yN[i] < hi) { mx += S[i * 3]; mz += S[i * 3 + 2]; n++; }
    if (n < 30) return { n, r: 0 };
    mx /= n; mz /= n; let xx = 0, zz = 0, xz = 0;
    for (let i = 0; i < N; i++) if (yN[i] >= lo && yN[i] < hi) { const dx = S[i * 3] - mx, dz = S[i * 3 + 2] - mz; xx += dx * dx; zz += dz * dz; xz += dx * dz; }
    const a = 0.5 * Math.atan2(2 * xz, xx - zz), tr = (xx + zz) / 2, d = Math.sqrt(((xx - zz) / 2) ** 2 + xz * xz);
    return { n, a, r: (tr + d) / Math.max(1e-9, tr - d) };
  };
  let P = pca(0.68, 0.84); const Q = pca(0.45, 0.62); if (P.r < 1.35 && Q.r > P.r) P = Q;
  if (!P.r) return { why: 'shape' };
  const F = new THREE.Vector3(-Math.sin(P.a), 0, Math.cos(P.a)); // perpendicular to the shoulders; the sign comes next
  // Toes reach well ahead of the shins; heels only a little behind.
  let fMax = -Infinity, fMin = Infinity, sh = 0, shN = 0;
  for (let i = 0; i < N; i++) {
    const p = S[i * 3] * F.x + S[i * 3 + 2] * F.z;
    if (yN[i] < 0.06) { fMax = Math.max(fMax, p); fMin = Math.min(fMin, p); } else if (yN[i] > 0.1 && yN[i] < 0.22) { sh += p; shN++; }
  }
  if (shN && fMax > fMin) { const s = sh / shN, score = (fMax - s) - (s - fMin); if (score < -0.012 * h) F.negate(); }
  const R = new THREE.Vector3().crossVectors(F, UP);
  // Origin: the middle of the legs.
  let ox = 0, oz = 0, on = 0;
  for (let i = 0; i < N; i++) if (yN[i] > 0.02 && yN[i] < 0.45) { ox += S[i * 3]; oz += S[i * 3 + 2]; on++; }
  if (!on) return { why: 'shape' };
  const O = new THREE.Vector3(ox / on, base, oz / on);
  const X = new Float32Array(N), Z = new Float32Array(N);
  for (let i = 0; i < N; i++) { const dx = S[i * 3] - O.x, dz = S[i * 3 + 2] - O.z; X[i] = (dx * R.x + dz * R.z) / h; Z[i] = -(dx * F.x + dz * F.z) / h; }
  const band = (lo, hi, test = () => true) => { const r = []; for (let i = 0; i < N; i++) if (yN[i] >= lo && yN[i] < hi && test(i)) r.push(i); return r; };
  const ext = (ids, A) => { let lo = Infinity, hi = -Infinity; for (const i of ids) { lo = Math.min(lo, A[i]); hi = Math.max(hi, A[i]); } return ids.length ? hi - lo : 0; };
  const mean = (ids, A, d = 0) => { if (!ids.length) return d; let s = 0; for (const i of ids) s += A[i]; return s / ids.length; };
  // Only people standing upright, with their arms down, walk.
  const all = band(-1, 2);
  if (Math.min(ext(all, X), ext(all, Z)) * h < 0.06) return { why: 'flat' };
  if (ext(band(0.06, 0.4), X) > 0.45) return { why: 'pose' };
  const top = band(0.88, 1.01);
  if (top.length && top.filter((i) => Math.abs(X[i]) > 0.13).length > 0.12 * top.length) return { why: 'arms' };
  // The two legs, followed up from the feet: in each height band the points are split in two around the leg centres
  // of the band below (a figure caught mid-stride has its legs apart front to back, not side to side).
  const LB0 = 0.03, LBS = 0.03, LBN = 16, cen = [];
  let prev = null;
  for (let j = 0; j < LBN; j++) {
    const y = LB0 + j * LBS;
    let ids = band(y - LBS / 2, y + LBS / 2);
    if (j > 10 && prev) { const mx = (prev[0][0] + prev[1][0]) / 2; ids = ids.filter((i) => Math.abs(X[i] - mx) < 0.12); } // hands hang beside the thighs
    if (ids.length < 12) { cen.push(prev ? prev.map((c) => c.slice()) : [[-0.05, 0], [0.05, 0]]); continue; }
    let c;
    if (!prev) {
      // First band: split along its longest horizontal direction.
      let mx = 0, mz = 0; for (const i of ids) { mx += X[i]; mz += Z[i]; } mx /= ids.length; mz /= ids.length;
      let xx = 0, zz = 0, xz = 0; for (const i of ids) { const dx = X[i] - mx, dz = Z[i] - mz; xx += dx * dx; zz += dz * dz; xz += dx * dz; }
      const a = 0.5 * Math.atan2(2 * xz, xx - zz), ux = Math.cos(a), uz = Math.sin(a);
      c = [[mx - ux * 0.05, mz - uz * 0.05], [mx + ux * 0.05, mz + uz * 0.05]];
    } else c = prev.map((q) => q.slice());
    for (let it = 0; it < 6; it++) {
      const acc = [[0, 0, 0], [0, 0, 0]];
      for (const i of ids) { const d0 = (X[i] - c[0][0]) ** 2 + (Z[i] - c[0][1]) ** 2, d1 = (X[i] - c[1][0]) ** 2 + (Z[i] - c[1][1]) ** 2, k = d0 <= d1 ? 0 : 1; acc[k][0] += X[i]; acc[k][1] += Z[i]; acc[k][2]++; }
      for (let k = 0; k < 2; k++) if (acc[k][2]) c[k] = [acc[k][0] / acc[k][2], acc[k][1] / acc[k][2]];
    }
    cen.push(c); prev = c;
  }
  // Left is the one further to the left at the top of the thighs.
  if (cen[LBN - 2][0][0] > cen[LBN - 2][1][0]) for (const c of cen) c.reverse();
  const legC = (s, y) => { const f = THREE.MathUtils.clamp((y - LB0) / LBS, 0, LBN - 1), j = Math.floor(f), k = Math.min(LBN - 1, j + 1), t = f - j; return [cen[j][s][0] + (cen[k][s][0] - cen[j][s][0]) * t, cen[j][s][1] + (cen[k][s][1] - cen[j][s][1]) * t]; };
  const midX = (legC(0, 0.45)[0] + legC(1, 0.45)[0]) / 2;
  const pelv = band(0.47, 0.58, (i) => Math.abs(X[i] - midX) < 0.1);
  const zP = mean(pelv, Z);
  // Seated (or crouching, cycling): thighs reach far forward of the pelvis just below hip height. A stride does not,
  // and the hands are outside this strip.
  const lap = band(0.36, 0.5, (i) => Math.abs(X[i] - midX) < 0.09).map((i) => Z[i]).sort((a, b) => a - b);
  const reach = lap.length ? Math.max(zP - lap[Math.floor(lap.length * 0.04)], lap[Math.floor(lap.length * 0.96)] - zP) : 0;
  if (reach > 0.2) return { why: 'seated', reach };
  const legs = [0, 1].map((s) => {
    const at = (yc, y) => { const c = legC(s, yc); return new THREE.Vector3(c[0], y, c[1]); };
    return { H: at(0.45, 0.505), K: at(0.285, 0.285), A: at(0.08, 0.045) };
  });
  const chest = band(0.6, 0.76, (i) => Math.abs(X[i] - midX) < 0.08);
  const xc = mean(chest, X, midX);
  const neckIds = band(0.84, 0.89, (i) => Math.abs(X[i] - xc) < 0.07);
  const neck = new THREE.Vector3(mean(neckIds, X, xc), 0.865, mean(neckIds, Z, zP));
  // Arms: in each height band, the gap between the side of the body and the arm hanging beside it.
  const B0 = 0.35, BS = 0.02, NB = 24;
  const arms = [-1, 1].map((sx) => {
    const U = (i) => sx * (X[i] - xc);
    const bands = Array.from({ length: NB }, () => []);
    for (let i = 0; i < N; i++) { const j = Math.round((yN[i] - B0) / BS); if (j >= 0 && j < NB) { const u = U(i); if (u > 0.02) bands[j].push(u); } }
    const thr = new Float32Array(NB).fill(NaN);
    bands.forEach((us, j) => {
      us.sort((a, b) => a - b);
      for (let k = 0; k < us.length - 1; k++) {
        const lo = us[k], g = us[k + 1] - lo;
        if (lo >= 0.035 && lo <= 0.19 && g >= 0.007 && us.length - k - 1 >= 4) { thr[j] = lo + g / 2; break; }
      }
    });
    const ok = []; thr.forEach((t, j) => { if (!Number.isNaN(t)) ok.push(j); });
    let lo;
    if (!ok.length) { thr.fill(0.1); lo = 0.44; } // arms against the body: a fixed margin, hands at the usual height
    else {
      for (let j = 0; j < NB; j++) if (Number.isNaN(thr[j])) {
        const a = ok.filter((k) => k < j).pop(), b = ok.find((k) => k > j);
        thr[j] = a === undefined ? thr[b] : b === undefined ? thr[a] : thr[a] + (thr[b] - thr[a]) * (j - a) / (b - a);
      }
      lo = Math.max(0.34, B0 + ok[0] * BS - 0.015);
    }
    const thrAt = (y) => { const f = THREE.MathUtils.clamp((y - B0) / BS, 0, NB - 1), j = Math.floor(f), k = Math.min(NB - 1, j + 1); return thr[j] + (thr[k] - thr[j]) * (f - j); };
    const shIds = band(0.76, 0.81, (i) => U(i) > 0.02);
    let uMax = 0; for (const i of shIds) uMax = Math.max(uMax, U(i));
    const uSh = uMax > 0.09 ? uMax - 0.03 : 0.09;
    const zIds = band(0.72, 0.8, (i) => U(i) > uSh - 0.02);
    const Sj = new THREE.Vector3(xc + sx * uSh, 0.81, mean(zIds, Z, zP));
    const elIds = band(0.6, 0.66, (i) => U(i) > thrAt(yN[i]) + 0.003);
    const E = elIds.length >= 5 ? new THREE.Vector3(mean(elIds, X), 0.63, mean(elIds, Z)) : new THREE.Vector3(Sj.x, 0.63, Sj.z);
    // Arms swung forward or back are brought to hang straight when standing still; anything more is left as made.
    let pitch = Math.atan2(-(E.z - Sj.z), -(E.y - Sj.y)); if (Math.abs(pitch) > 0.45) pitch = 0;
    return { S: Sj, E, thrAt, lo, uSh, yEl: 0.63, pitch };
  });
  return { h, base, O, F, R, yaw: Math.atan2(-F.x, -F.z), midX, legC, xc, reach, hips: new THREE.Vector3(midX, 0.53, zP), neck, legs, arms };
}

// Skin weights (up to 4 bones) for a point in the figure's frame, in fractions of its height.
// Bones: 0 hips, 1 torso, 2 head, 3/4 left shoulder/elbow, 5/6 right, 7/8/9 left hip/knee/ankle, 10/11/12 right.
function weigher(fit) {
  const w = new Float32Array(13);
  return (x, y, z) => {
    w.fill(0);
    const side = x >= fit.xc ? 1 : 0, A = fit.arms[side], u = (side ? 1 : -1) * (x - fit.xc);
    let wa = 0;
    if (y > A.lo - 0.012 && y < 0.88) {
      const t = A.thrAt(y);
      const below = smooth(t - 0.006, t + 0.006, u) * smooth(A.lo - 0.012, A.lo + 0.008, y);
      const top = smooth(A.uSh - 0.055, A.uSh - 0.01, u) * (1 - smooth(0.835, 0.875, y));
      const k = smooth(0.75, 0.8, y);
      wa = below * (1 - k) + top * k;
    }
    if (wa > 0) { const fo = smooth(A.yEl + 0.03, A.yEl - 0.03, y); w[3 + side * 2] += wa * (1 - fo); w[4 + side * 2] += wa * fo; }
    const rest = 1 - wa;
    if (rest <= 0) return w;
    const wl = smooth(0.545, 0.455, y);
    if (wl > 0) {
      // Nearer the right leg's centre or the left's at this height, blended where they meet (the crotch, skirts).
      const cl = fit.legC(0, y), cr = fit.legC(1, y), dl = Math.hypot(x - cl[0], z - cl[1]), dr = Math.hypot(x - cr[0], z - cr[1]);
      const kR = smooth(0.012, -0.012, dr - dl);
      for (let s = 0; s < 2; s++) {
        const k = s ? kR : 1 - kR; if (k <= 0) continue;
        const L = fit.legs[s], shin = smooth(L.K.y + 0.03, L.K.y - 0.03, y), foot = smooth(0.085, 0.045, y), b = 7 + s * 3, ww = rest * wl * k;
        w[b] += ww * (1 - shin); w[b + 1] += ww * shin * (1 - foot); w[b + 2] += ww * shin * foot;
      }
    }
    const body = rest * (1 - wl);
    if (body > 0) { const hd = smooth(0.845, 0.885, y), to = smooth(0.52, 0.62, y) * (1 - hd); w[2] += body * hd; w[1] += body * to; w[0] += body * (1 - hd - to); }
    return w;
  };
}

// Neighbouring vertices: shared triangle edges, plus vertices at the same spot (UV seams split them).
function neighbours(pos, index, n) {
  const pairs = [];
  const tri = index ? index.length / 3 : n / 3, at = (t, k) => (index ? index[t * 3 + k] : t * 3 + k);
  for (let t = 0; t < tri; t++) for (let k = 0; k < 3; k++) pairs.push(at(t, k), at(t, (k + 1) % 3));
  const same = new Map();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[i * 3] * 2e4)},${Math.round(pos[i * 3 + 1] * 2e4)},${Math.round(pos[i * 3 + 2] * 2e4)}`;
    const j = same.get(key); if (j === undefined) same.set(key, i); else pairs.push(i, j);
  }
  const deg = new Int32Array(n + 1);
  for (let e = 0; e < pairs.length; e += 2) { deg[pairs[e] + 1]++; deg[pairs[e + 1] + 1]++; }
  for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
  const adj = new Int32Array(deg[n]), fill = deg.slice(0, n);
  for (let e = 0; e < pairs.length; e += 2) { const a = pairs[e], b = pairs[e + 1]; adj[fill[a]++] = b; adj[fill[b]++] = a; }
  return { start: deg, adj };
}

// The figure's geometry in its own frame, as plain float attributes, with skin weights: from the regions above,
// carried down into fingertips that touch the thigh (they are joined to the hand, not to the leg), then smoothed
// along the surface so joints bend without creases.
function bake(src, M, weigh, h, fit) {
  const g = src.geometry, P = g.attributes.position, n = P.count, geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3), W = new Float32Array(n * 13);
  for (let i = 0; i < n; i++) {
    _v.fromBufferAttribute(P, i).applyMatrix4(M); pos[i * 3] = _v.x; pos[i * 3 + 1] = _v.y; pos[i * 3 + 2] = _v.z;
    W.set(weigh(_v.x / h, _v.y / h, _v.z / h), i * 13);
  }
  const flip = M.determinant() < 0; // mirrored in the model: keep the faces pointing out
  let index = null;
  if (g.index || flip) {
    const s0 = g.index ? g.index.array : null, cnt = g.index ? g.index.count : n;
    index = new Uint32Array(cnt);
    for (let t = 0; t < cnt; t += 3) for (let k = 0; k < 3; k++) { const kk = flip ? [0, 2, 1][k] : k; index[t + k] = s0 ? s0[t + kk] : t + kk; }
  }
  const { start, adj } = neighbours(pos, index, n);
  for (let s = 0; s < 2; s++) {
    const A = fit.arms[s], yMax = (A.lo + 0.04) * h, sx = s ? 1 : -1, arm = (i) => W[i * 13 + 3 + s * 2] + W[i * 13 + 4 + s * 2];
    const queue = [];
    for (let i = 0; i < n; i++) if (pos[i * 3 + 1] < yMax && arm(i) >= 0.5 && sx * (pos[i * 3] / h - fit.xc) > 0) queue.push(i);
    while (queue.length) {
      const i = queue.pop();
      for (let e = start[i]; e < start[i + 1]; e++) {
        const j = adj[e];
        const yj = pos[j * 3 + 1] / h;
        // Only near the hand: beside the body and at most a hand's length below where the arm was last seen.
        if (yj * h >= yMax || yj < A.lo - 0.12 || arm(j) >= 0.5 || sx * (pos[j * 3] / h - fit.xc) < A.thrAt(yj) - 0.035) continue;
        W.copyWithin(j * 13, i * 13, i * 13 + 13); queue.push(j);
      }
    }
  }
  const T = new Float32Array(n * 13);
  for (let it = 0; it < 4; it++) {
    for (let i = 0; i < n; i++) {
      const d = start[i + 1] - start[i], o = i * 13;
      if (!d) { for (let b = 0; b < 13; b++) T[o + b] = W[o + b]; continue; }
      for (let b = 0; b < 13; b++) { let acc = 0; for (let e = start[i]; e < start[i + 1]; e++) acc += W[adj[e] * 13 + b]; T[o + b] = 0.5 * W[o + b] + 0.5 * acc / d; }
    }
    W.set(T);
  }
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), order = [];
  for (let i = 0; i < n; i++) {
    const o = i * 13;
    order.length = 0; for (let b = 0; b < 13; b++) if (W[o + b] > 1e-3) order.push(b);
    order.sort((a, b) => W[o + b] - W[o + a]); if (order.length > 4) order.length = 4;
    let sum = 0; for (const b of order) sum += W[o + b];
    order.forEach((b, k) => { si[i * 4 + k] = b; sw[i * 4 + k] = W[o + b] / (sum || 1); });
    if (!order.length) sw[i * 4] = 1;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const Nn = g.attributes.normal;
  if (Nn) { const nm = new THREE.Matrix3().getNormalMatrix(M), nor = new Float32Array(n * 3); for (let i = 0; i < n; i++) { _v.fromBufferAttribute(Nn, i).applyMatrix3(nm).normalize(); nor[i * 3] = _v.x; nor[i * 3 + 1] = _v.y; nor[i * 3 + 2] = _v.z; } geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); }
  for (const name of ['uv', 'uv1', 'uv2', 'uv3', 'color']) {
    const A = g.attributes[name]; if (!A) continue;
    const k = A.itemSize, arr = new Float32Array(n * k), get = [(i) => A.getX(i), (i) => A.getY(i), (i) => A.getZ(i), (i) => A.getW(i)];
    for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) arr[i * k + c] = get[c](i);
    geo.setAttribute(name, new THREE.BufferAttribute(arr, k));
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  if (index) geo.setIndex(new THREE.BufferAttribute(index, 1));
  for (const gr of g.groups) geo.addGroup(gr.start, gr.count, gr.materialIndex);
  if (g.drawRange.count !== Infinity || g.drawRange.start) geo.setDrawRange(g.drawRange.start, g.drawRange.count);
  if (!Nn) geo.computeVertexNormals();
  return geo;
}

// ---------- One walking figure ----------
class Walker extends Rig {
  constructor(fig, fit, people) {
    super();
    this.fig = fig; this.people = people; this.fit = fit;
    const h = (this.h = fit.h), J = (p) => p.clone().multiplyScalar(h);
    const root = (this.group = new THREE.Group()); root.name = '__walker';
    const bones = [];
    const bone = (name, parent, pos, rx = 0) => { const b = new THREE.Bone(); b.name = name; b.position.copy(pos); b.rotation.set(rx, 0, 0); parent.add(b); bones.push(b); return b; };
    const hipsP = J(fit.hips), torsoW = hipsP.clone().add(_v.set(0, 0.04 * h, 0));
    this.hips = bone('hips', root, hipsP);
    this.torso = bone('torso', this.hips, new THREE.Vector3(0, 0.04 * h, 0));
    this.head = bone('head', this.torso, J(fit.neck).sub(torsoW));
    const rx = (p, a) => p.applyAxisAngle(_w.set(1, 0, 0), a);
    this.arms = [-1, 1].map((sx, s) => {
      const A = fit.arms[s], Sw = J(A.S), Ew = J(A.E);
      const shb = bone(sx < 0 ? 'shoulder.L' : 'shoulder.R', this.torso, Sw.clone().sub(torsoW), A.pitch);
      const el = bone(sx < 0 ? 'elbow.L' : 'elbow.R', shb, rx(Ew.clone().sub(Sw), -A.pitch));
      return { sh: shb, el, sx };
    });
    // Legs are bound as they stand (a figure caught mid-stride included), so the animation can straighten them.
    let sink = 0, hipY = 0;
    this.legs = [-1, 1].map((sx, s) => {
      const L = fit.legs[s], H = J(L.H), K = J(L.K), A = J(L.A);
      const tt = Math.atan2(-(K.z - H.z), -(K.y - H.y)), ts = Math.atan2(-(A.z - K.z), -(A.y - K.y));
      const hip = bone(sx < 0 ? 'hip.L' : 'hip.R', this.hips, H.clone().sub(hipsP), tt);
      const knee = bone(sx < 0 ? 'knee.L' : 'knee.R', hip, rx(K.clone().sub(H), -tt), ts - tt);
      const ankle = bone(sx < 0 ? 'ankle.L' : 'ankle.R', knee, rx(A.clone().sub(K), -ts), -ts);
      sink = Math.max(sink, K.distanceTo(H) + A.distanceTo(K) - (H.y - A.y)); hipY += H.y / 2;
      return { hip, knee, ankle, sx };
    });
    // Bones in the order the weights use.
    const B = [this.hips, this.torso, this.head, this.arms[0].sh, this.arms[0].el, this.arms[1].sh, this.arms[1].el,
      this.legs[0].hip, this.legs[0].knee, this.legs[0].ankle, this.legs[1].hip, this.legs[1].knee, this.legs[1].ankle];
    this.bones = B;
    // The figure's meshes, moved into its frame and bound to the bones.
    const frame = new THREE.Matrix4().makeRotationY(fit.yaw).setPosition(fit.O.x, fit.base, fit.O.z), inv = frame.clone().invert();
    const weigh = weigher(fit);
    this.meshes = [];
    for (const src of fig.meshes) {
      if (!src.geometry?.attributes?.position) continue;
      src.updateWorldMatrix(true, false);
      const geo = bake(src, inv.clone().multiply(src.matrixWorld), weigh, h, fit);
      const sm = new THREE.SkinnedMesh(geo, src.material);
      sm.name = src.name || 'Figure'; sm.castShadow = src.castShadow; sm.receiveShadow = src.receiveShadow; sm.renderOrder = src.renderOrder;
      sm.walker = this; sm.src = src; sm.userData.dmgFig = fig.id;
      root.add(sm); this.meshes.push(sm);
    }
    root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(B);
    // Generous bounds, so the moving limbs are never culled and rays only look closer when they come near.
    this.reach = new THREE.Box3(new THREE.Vector3(-0.4 * h, -0.05 * h, -0.4 * h), new THREE.Vector3(0.4 * h, 1.08 * h, 0.4 * h));
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.5 * h, 0), 0.66 * h), walker = this;
    for (const sm of this.meshes) {
      sm.bind(this.skeleton, sm.matrixWorld);
      sm.boundingBox = this.reach.clone(); sm.boundingSphere = sphere.clone();
      sm.geometry.boundingBox = this.reach.clone(); sm.geometry.boundingSphere = sphere.clone();
      sm.raycast = function (rc, out) { walker.raycast(this, rc, out); };
    }
    this.blob = blobShadow(); this.blob.name = '__walkerShadow';
    this.K = { hip0: hipsP.clone().add(_v.set(0, sink, 0)), proneY: 0, proneZ: 0, legScale: 1.05 * hipY, armOut: 0, armSwing: 0.75,
      L1: J(fit.arms[1].S).distanceTo(J(fit.arms[1].E)), L2: 0.16 * h, blob: 0.9 * h / 1.73 };
    this.size = 1;
    this.initRig(false);
    this.castShadow = this.meshes.some((m) => m.castShadow);
    // Where it stands, and its pace.
    this.home0 = new THREE.Vector3(fit.O.x, 0, fit.O.z); this.home = this.home0.clone();
    this.pos = this.home0.clone(); this.yaw0 = this.yaw = fit.yaw; this.base0 = fit.base;
    this.basic = true; // simple procedural walk only (captured clips distort figures fitted from their shape)
    this.pace = rand(0.95, 1.3); this.state = 'idle'; this.wait = rand(0.3, 3.5); this.speed = 0; this.target = new THREE.Vector3();
    this.fl = 0; this.flDir = new THREE.Vector3(); this.probeT = 0; this.blockT = 0; this.frame = 0; this.cache = new Map();
    this.saved = { c: fig.c.clone(), base: fig.base, box: fig.box.clone() };
    this.hidden = [];
  }
  place() {
    const v = this.people.v;
    this.statics = this.people.near(this.home0, ROAM + FAR);
    const f = this.floorAt(this.pos.x, this.base0 + 0.6, this.pos.z, 1.2);
    this.floorY = f !== null && Math.abs(f - this.base0) < 0.3 ? f : this.base0;
    this.group.position.set(this.pos.x, this.floorY, this.pos.z); this.group.rotation.y = this.yaw;
    v.modelRoot.add(this.group); v.scene.add(this.blob);
    // The original stays in the model for export and the outliner, but cameras and rays stop seeing it.
    for (const n of this.fig.nodes) n.traverse((o) => { if (o.isMesh) { this.hidden.push([o, o.layers.mask]); o.layers.set(HIDE); } });
    this.update(0.001, null);
  }
  dispose() {
    for (const [o, mask] of this.hidden) o.layers.mask = mask;
    this.hidden = [];
    this.group.parent?.remove(this.group); this.blob.parent?.remove(this.blob);
    for (const m of this.meshes) { m.geometry.dispose(); this.people.damage.figOf.delete(m); }
    this.blob.material.map.dispose(); this.blob.material.dispose(); this.blob.geometry.dispose();
    const f = this.fig; f.walker = null; f.c.copy(this.saved.c); f.base = this.saved.base; f.box.copy(this.saved.box);
  }

  // ---------- Rays ----------
  floorAt(x, y, z, far) {
    const hit = this.people.ray(this.statics, _a.set(x, y, z), DOWN, far);
    if (hit) return hit.point.y;
    const g = Math.min(this.people.v.bounds?.min.y ?? 0, 0); // open ground carries on past the model, as for you
    return y - far <= g && g <= y ? g : null;
  }
  // Can it walk straight from a to b: nothing in the way at knee and chest height (or to either side of it), and
  // level floor all along (no steps or drops).
  clear(a, b) {
    const d = _c.subVectors(b, a).setY(0), L = d.length(); if (L < 0.05) return true;
    d.divideScalar(L);
    const side = _w.set(-d.z, 0, d.x).multiplyScalar(0.18 * this.h / 1.75), P = this.people;
    for (const [hy, off] of [[0.22, 0], [0.62, 0], [0.62, 1], [0.62, -1]]) {
      const o = _b.set(a.x + side.x * off, this.floorY + hy * this.h, a.z + side.z * off);
      if (P.ray(this.statics, o, d, L + 0.35)) return false;
    }
    const n = Math.max(1, Math.ceil(L / 0.6)), dd = d.clone();
    for (let i = 1; i <= n; i++) {
      const t = (i / n) * L, y = this.floorAt(a.x + dd.x * t, this.floorY + 0.6, a.z + dd.z * t, 1.4);
      if (y === null || Math.abs(y - this.floorY) > 0.22) return false;
    }
    return true;
  }
  // Exact hits on the posed surface (shots, picking, bumping into it), tested against the skinned triangles.
  raycast(mesh, rc, out) {
    if (this.dead || !this.group.visible) return;
    _inv.copy(this.group.matrixWorld).invert(); _ray.copy(rc.ray).applyMatrix4(_inv);
    if (!_ray.intersectsBox(this.reach)) return;
    const { P } = this.posed(mesh), g = mesh.geometry, I = g.index ? g.index.array : null, n = (I ? I.length : P.length / 3) / 3;
    const o = rc.ray.origin, dir = rc.ray.direction;
    let best = null, bt = Infinity;
    for (let t = 0; t < n; t++) {
      const ia = I ? I[t * 3] : t * 3, ib = I ? I[t * 3 + 1] : t * 3 + 1, ic = I ? I[t * 3 + 2] : t * 3 + 2;
      // Möller–Trumbore, both faces.
      const ax = P[ia * 3], ay = P[ia * 3 + 1], az = P[ia * 3 + 2];
      const e1x = P[ib * 3] - ax, e1y = P[ib * 3 + 1] - ay, e1z = P[ib * 3 + 2] - az, e2x = P[ic * 3] - ax, e2y = P[ic * 3 + 1] - ay, e2z = P[ic * 3 + 2] - az;
      const px = dir.y * e2z - dir.z * e2y, py = dir.z * e2x - dir.x * e2z, pz = dir.x * e2y - dir.y * e2x;
      const det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-12) continue;
      const id = 1 / det, tx = o.x - ax, ty = o.y - ay, tz = o.z - az;
      const u = (tx * px + ty * py + tz * pz) * id; if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const v = (dir.x * qx + dir.y * qy + dir.z * qz) * id; if (v < 0 || u + v > 1) continue;
      const tt = (e2x * qx + e2y * qy + e2z * qz) * id;
      if (tt < rc.near || tt > rc.far || tt >= bt) continue;
      bt = tt; best = { t, ia, ib, ic, nx: e1y * e2z - e1z * e2y, ny: e1z * e2x - e1x * e2z, nz: e1x * e2y - e1y * e2x };
    }
    if (!best) return;
    let mi = 0; for (const gr of g.groups) if (best.t * 3 >= gr.start && best.t * 3 < gr.start + gr.count) { mi = gr.materialIndex; break; }
    const normal = new THREE.Vector3(best.nx, best.ny, best.nz).transformDirection(_inv); // in the mesh's own frame, as three.js reports it
    out.push({ distance: bt, point: rc.ray.at(bt, new THREE.Vector3()), object: mesh, face: { a: best.ia, b: best.ib, c: best.ic, normal, materialIndex: mi }, faceIndex: best.t });
  }
  // World positions and normals of a mesh in the current pose (cached for the frame).
  posed(mesh) {
    let c = this.cache.get(mesh);
    if (c && c.frame === this.frame) return c;
    if (this.boneFrame !== this.frame) {
      this.boneFrame = this.frame;
      this.bm ||= this.bones.map(() => new THREE.Matrix4());
      this.bones.forEach((b, i) => this.bm[i].multiplyMatrices(b.matrixWorld, this.skeleton.boneInverses[i]));
    }
    const g = mesh.geometry, Pa = g.attributes.position.array, Na = g.attributes.normal?.array, SI = g.attributes.skinIndex.array, SW = g.attributes.skinWeight.array, n = Pa.length / 3;
    if (!c) { c = { P: new Float32Array(n * 3), N: new Float32Array(n * 3) }; this.cache.set(mesh, c); }
    c.frame = this.frame;
    const P = c.P, N = c.N, bm = this.bm;
    for (let i = 0; i < n; i++) {
      const x = Pa[i * 3], y = Pa[i * 3 + 1], z = Pa[i * 3 + 2], nx = Na ? Na[i * 3] : 0, ny = Na ? Na[i * 3 + 1] : 1, nz = Na ? Na[i * 3 + 2] : 0;
      let X = 0, Y = 0, Z = 0, NX = 0, NY = 0, NZ = 0;
      for (let k = 0; k < 4; k++) {
        const w = SW[i * 4 + k]; if (!w) continue;
        const e = bm[SI[i * 4 + k]].elements;
        X += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); Y += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); Z += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
        NX += w * (e[0] * nx + e[4] * ny + e[8] * nz); NY += w * (e[1] * nx + e[5] * ny + e[9] * nz); NZ += w * (e[2] * nx + e[6] * ny + e[10] * nz);
      }
      const L = Math.hypot(NX, NY, NZ) || 1;
      P[i * 3] = X; P[i * 3 + 1] = Y; P[i * 3 + 2] = Z; N[i * 3] = NX / L; N[i * 3 + 1] = NY / L; N[i * 3 + 2] = NZ / L;
    }
    return c;
  }

  // ---------- Behaviour ----------
  plan() {
    for (let k = 0; k < 10; k++) {
      const a = rand(0, Math.PI * 2), d = rand(0.9, ROAM);
      const t = _v.set(this.home.x + Math.cos(a) * d, 0, this.home.z + Math.sin(a) * d);
      if (t.distanceTo(_w.set(this.pos.x, 0, this.pos.z)) < 0.8 || t.distanceTo(this.home0) > ROAM + FAR - 1) continue;
      if (this.people.walkers.some((o) => o !== this && o.state !== 'idle' && o.target.distanceTo(t) < 0.9)) continue;
      if (this.clear(this.pos, t)) { this.target.copy(t); this.state = 'walk'; this.top = this.pace; this.blockT = 0; return; }
    }
    this.state = 'idle'; this.wait = rand(1, 3);
  }
  // Shot at (or caught near a blast): a flinch away from the hit, then a run for it.
  hurt(dir) {
    if (this.dead) return;
    if (this.state !== 'flee') this.playOnce?.('Hit_Chest'); // a flinch, then they run
    this.fl = 1; this.flDir.set(dir.x, 0, dir.z); if (this.flDir.lengthSq() < 1e-6) this.flDir.set(1, 0, 0); this.flDir.normalize();
    for (const a of [0, 0.5, -0.5, 1, -1, 1.6, -1.6]) {
      const d = this.flDir.clone().applyAxisAngle(UP, a), t = _v.set(this.pos.x, 0, this.pos.z).addScaledVector(d, rand(2.6, 3.6));
      if (t.distanceTo(this.home0) > ROAM + FAR - 1) continue;
      if (this.clear(this.pos, t)) { this.target.copy(t); this.state = 'flee'; this.top = rand(2.9, 3.4); this.blockT = 0; return; }
    }
  }
  die() { this.dead = true; this.group.visible = false; this.blob.visible = false; this.speed = 0; }
  revive() {
    if (!this.dead) return;
    this.dead = false; this.group.visible = true; this.blob.visible = true;
    this.pos.copy(this.home0); this.home.copy(this.home0); this.yaw = this.yaw0; this.floorY = this.base0;
    this.state = 'idle'; this.wait = rand(1, 3); this.speed = 0; this.fl = 0;
    this.update(0.001, null);
  }
  // Returns true while it moves.
  update(dt, player) {
    if (this.dead) return false;
    const fig = this.fig, v = this.people.v;
    // Follows its original in the outliner, and its material if the material editor swaps it.
    const shown = fig.nodes.every((n) => v.visibleChain(n));
    if (shown !== this.group.visible) { this.group.visible = shown; this.blob.visible = shown; v.shadowsDirty(); }
    if (!shown) return false;
    for (const m of this.meshes) if (m.material !== m.src.material) m.material = m.src.material;
    let want = 0;
    if (this.state === 'idle') { this.wait -= dt; if (this.wait <= 0) this.plan(); }
    else {
      const to = _v.set(this.target.x - this.pos.x, 0, this.target.z - this.pos.z), dist = to.length();
      if (dist < 0.15) { this.state = 'idle'; this.wait = this.top > 2 ? rand(0.4, 1.2) : rand(1.5, 6); if (this.top > 2) this.home.copy(this.pos).setY(0); }
      else {
        const dy = wrap(Math.atan2(-to.x, -to.z) - this.yaw);
        this.yaw = wrap(this.yaw + THREE.MathUtils.clamp(dy, -3.2 * dt, 3.2 * dt));
        want = this.top * THREE.MathUtils.clamp((Math.cos(dy) - 0.2) / 0.8, 0.18, 1) * Math.min(1, 0.35 + dist / 0.8);
        // Someone in the way (you, or another walker): wait, then find another way.
        const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
        const ahead = (p, r) => { const dx = p.x - this.pos.x, dz = p.z - this.pos.z, along = dx * fx + dz * fz; return along > 0 && along < r && Math.abs(dx * fz - dz * fx) < 0.55; };
        let blocked = !!player && ahead(player, 0.95);
        for (const o of this.people.walkers) if (o !== this && !o.dead && ahead(o.pos, 0.8)) { blocked = true; break; }
        this.probeT -= dt;
        if (!blocked && this.probeT <= 0) { this.probeT = 0.25; if (!this.clear(this.pos, _w.set(this.pos.x + fx * 0.5, 0, this.pos.z + fz * 0.5))) { this.state = 'idle'; this.wait = rand(0.3, 1); } }
        if (blocked) { want = 0; this.blockT += dt; if (this.blockT > 1.1) { this.state = 'idle'; this.wait = rand(0.2, 0.8); } } else this.blockT = 0;
      }
    }
    this.speed += (want - this.speed) * Math.min(1, dt * (want > this.speed ? 3 : 6));
    if (this.speed > 0.005) {
      const nx = this.pos.x - Math.sin(this.yaw) * this.speed * dt, nz = this.pos.z - Math.cos(this.yaw) * this.speed * dt;
      const fy = this.floorAt(nx, this.floorY + 0.5, nz, 1.2);
      // A kerb's height up at most, a step down, and room for the head (not into a car or under a table).
      const up = fy === null ? 0 : fy - this.floorY;
      const ok = fy !== null && up <= 0.2 && up >= -0.3 && (up < 0.04 || !this.people.ray(this.statics, _b.set(nx, fy + 0.05, nz), UP, 0.9 * this.h));
      if (!ok) { this.speed = 0; this.state = 'idle'; this.wait = rand(0.3, 1); }
      else { this.pos.x = nx; this.pos.z = nz; this.floorY += (fy - this.floorY) * Math.min(1, dt * 14); }
    }
    this.group.position.set(this.pos.x, this.floorY, this.pos.z); this.group.rotation.y = this.yaw;
    const moving = Rig.prototype.update.call(this, dt, { fwd: this.speed, floorY: this.floorY, feetY: this.floorY });
    // Rocked back from a hit, in its own frame (the walk sets the torso's x and y turns each frame, not its z).
    this.torso.rotation.z = 0;
    if (this.fl > 0) {
      this.fl = Math.max(0, this.fl - dt / 0.45);
      const k = Math.sin(Math.PI * (1 - this.fl)) * 0.32, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
      const lx = c * this.flDir.x - s * this.flDir.z, lz = s * this.flDir.x + c * this.flDir.z;
      this.torso.rotation.x += k * lz; this.torso.rotation.z = -k * lx; this.head.rotation.x += 0.6 * k * lz;
    }
    this.group.updateMatrixWorld(true);
    this.frame++;
    // Keep the damage system's idea of where the figure is current.
    fig.c.set(this.pos.x, this.floorY + this.h / 2, this.pos.z); fig.base = this.floorY;
    fig.box.setFromCenterAndSize(fig.c, _v.set(0.5 * this.h, this.h, 0.5 * this.h));
    return moving || this.speed > 0.005 || this.fl > 0;
  }
}

// ---------- All walkers ----------
export class People extends EventTarget {
  constructor(viewer, damage, tour) {
    super();
    this.v = viewer; this.damage = damage; this.tour = tour;
    this.walkers = []; this.queue = []; this.tried = new WeakSet(); this.still = new Map();
    this.rc = new THREE.Raycaster(); this.rc.firstHitOnly = true;
    this.enabled = lsGet(storeKey('people')) !== '0';
    viewer.addEventListener('model', () => this.rebuild());
    damage.addEventListener('change', () => this.sync());
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
  }
  setEnabled(on) {
    this.enabled = on;
    lsSet(storeKey('people'), on ? '1' : '0');
    if (on) { this.tried = new WeakSet(); this.still.clear(); }
    this.sync();
    this.dispatchEvent(new Event('change'));
  }
  rebuild() {
    for (const w of [...this.walkers]) this.remove(w);
    this.queue = []; this.tried = new WeakSet(); this.still.clear(); this.boxes = null;
    this.sync();
  }
  remove(w) {
    this.walkers.splice(this.walkers.indexOf(w), 1);
    const f = w.fig, dead = w.dead;
    w.dispose();
    // Blown up before walking stopped: it stays gone until repaired.
    if (dead && f.state === 'gone') { f.hidden = f.nodes.map((n) => [n, n.visible]); for (const n of f.nodes) n.visible = false; }
    this.v.shadowsDirty();
  }
  // Matches walkers to the figures the damage system knows. Fitting is spread over frames (see update).
  sync() {
    const figs = this.enabled && this.v.model ? this.damage.figures.filter((f) => f.kind !== 'animal') : [];
    const keep = new Set(figs);
    let changed = false;
    for (const w of [...this.walkers]) if (!keep.has(w.fig)) { this.remove(w); changed = true; }
    this.queue = this.queue.filter((f) => keep.has(f));
    for (const f of figs) if (!f.walker && f.state === 'ok' && !this.tried.has(f) && !this.queue.includes(f)) this.queue.push(f);
    if (changed) this.dispatchEvent(new Event('change'));
  }
  build(f) {
    this.tried.add(f);
    const cap = this.v.isPhone ? MAX_WALKERS_PHONE : MAX_WALKERS;
    if (this.walkers.length >= cap) { this.still.set(f, 'limit'); return; }
    let fit;
    try { fit = fitFigure(f.meshes, f.box); } catch (e) { console.warn('Could not fit a skeleton to', f.name, e); fit = { why: 'shape' }; }
    if (fit.why) { this.still.set(f, fit.why); return; }
    const w = new Walker(f, fit, this);
    f.walker = w;
    for (const m of w.meshes) this.damage.figOf.set(m, f);
    this.walkers.push(w);
    w.place();
    this.v.shadowsDirty();
  }
  // Model meshes near a walker's patch: what its rays test (the ground is added when it shows).
  near(c, r) {
    if (!this.boxes) {
      this.boxes = [];
      // Figures that stand still count as obstacles; the originals of walkers are out of the rays' sight.
      this.v.model?.traverse((o) => { if (o.isMesh && !(o.name || '').startsWith('__')) this.boxes.push([o, new THREE.Box3().setFromObject(o)]); });
    }
    const area = new THREE.Box3(new THREE.Vector3(c.x - r, -Infinity, c.z - r), new THREE.Vector3(c.x + r, Infinity, c.z + r));
    return this.boxes.filter(([, b]) => b.intersectsBox(area)).map(([o]) => o);
  }
  ray(list, o, d, far) {
    const rc = this.rc; rc.set(o, d); rc.far = far;
    const targets = this.v.groundMesh.visible ? [...list, this.v.groundMesh] : list;
    const hits = rc.intersectObjects(targets, false);
    let leaf = null;
    for (const x of hits) {
      const m = Array.isArray(x.object.material) ? x.object.material[x.face?.materialIndex ?? 0] : x.object.material;
      if (m?.visible === false || x.object.userData.noCollide || !this.v.visibleChain(x.object)) continue;
      if (isPlantHit(x) && x.object.userData.plantMats) { // a mixed mesh (lawn + shrubs): look past its plant faces
        rc.firstHitOnly = false; const all = rc.intersectObject(x.object, false); rc.firstHitOnly = true;
        const solid = all.find((y) => !isPlantHit(y)); if (solid) { hits.push(solid); hits.sort((p, q) => p.distance - q.distance); }
      }
      if (isPlantHit(x)) { if (!leaf && d.y < -0.7 && Math.abs(x.face?.normal ? _pn.copy(x.face.normal).transformDirection(x.object.matrixWorld).y : 0) > 0.5) leaf = x; continue; }
      return x;
    }
    return leaf;
  }
  // Something set down on top of walkers (a placed car): they are pushed clear of its footprint and run off.
  // ob: an oriented box on the ground (centre c, axes u and w, half sizes ex and ez, heights y0..y1).
  evict(ob) {
    for (const w of this.walkers) {
      if (w.dead || w.floorY > ob.y1 || w.floorY + w.h < ob.y0) continue;
      const dx = w.pos.x - ob.c.x, dz = w.pos.z - ob.c.z, a = dx * ob.u.x + dz * ob.u.z, b = dx * ob.w.x + dz * ob.w.z, m = 0.35;
      const pa = ob.ex + m - Math.abs(a), pb = ob.ez + m - Math.abs(b);
      if (pa <= 0 || pb <= 0) continue;
      const ax = pa < pb ? ob.u : ob.w, k = (pa < pb ? Math.sign(a || 1) * (pa + 0.05) : Math.sign(b || 1) * (pb + 0.05));
      w.pos.x += ax.x * k; w.pos.z += ax.z * k;
      const f = w.floorAt(w.pos.x, w.floorY + 0.6, w.pos.z, 1.4); if (f !== null) w.floorY = f;
      w.hurt(new THREE.Vector3(ax.x * Math.sign(k), 0, ax.z * Math.sign(k)));
      w.update(0.001, null);
    }
  }
  // Placed or removed objects: walkers look again at what is around them.
  refreshStatics() { this.boxes = null; for (const w of this.walkers) w.statics = this.near(w.home0, ROAM + FAR); }
  // Figures that stay still, by reason.
  stillCounts() { const r = {}; for (const why of this.still.values()) r[why] = (r[why] || 0) + 1; return r; }
  update(dt) {
    if (this.queue.length) {
      const t0 = performance.now();
      while (this.queue.length && performance.now() - t0 < 12) this.build(this.queue.shift());
      if (!this.queue.length) this.dispatchEvent(new Event('change'));
    }
    if (!this.walkers.length) { if (this.anim) { this.anim = false; this.v.setAnimating('people', false); } return; }
    const player = this.tour?.active ? this.tour.pos : null;
    let moving = false;
    for (const w of this.walkers) if (w.update(dt, player)) moving = true;
    // Frames are asked for only while a figure that is moving can be seen, or is close enough to walk into
    // view: holding the whole image "live" for somebody pacing in another room costs every surface on screen
    // its still-frame refinement, and so does redrawing the sun's shadows for them (see seen.js).
    const live = moving && anySeen(this.v.camera, this.walkers.map((w) => w.group), 1.1);
    if (live) this.v.shadowsDirty(true);
    if (live !== !!this.anim) { this.anim = live; this.v.setAnimating('people', live); }
  }
}
