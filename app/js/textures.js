// Procedural, tileable PBR texture sets: albedo (sRGB), normal, ORM (AO/rough/metal).
// Everything is generated on the CPU into DataTextures so the viewer ships with no image assets.
import * as THREE from 'three';

// How hard a texture is filtered when a surface is seen almost edge-on - a worktop, a floor running away from
// you, a wall at a slant. Too little and fine detail breaks into moire fringes that crawl as the camera moves.
// Desktops have had 16x anisotropic filtering for years and barely feel it; a phone pays for every tap, so it
// keeps the cheaper 8. The viewer passes its renderer in once; everything after that can just ask.
let maxAniso = 8;
export function textureSharpness(renderer) {
  if (renderer) maxAniso = renderer.capabilities.getMaxAnisotropy();
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return Math.min(phone ? 8 : 16, maxAniso);
}

export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Periodic value noise; px/py are lattice periods so the result tiles.
class Lattice {
  constructor(seed, px, py) {
    this.px = px; this.py = py;
    const r = rng(seed * 7919 + px * 31 + py);
    this.v = new Float32Array(px * py);
    for (let i = 0; i < this.v.length; i++) this.v[i] = r();
  }
  at(x, y) {
    const { px, py, v } = this;
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py;
    const x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
    const u = xf * xf * (3 - 2 * xf), w = yf * yf * (3 - 2 * yf);
    const a = v[y0 * px + x0], b = v[y0 * px + x1], c = v[y1 * px + x0], d = v[y1 * px + x1];
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  }
}

// Tileable fBm in uv space. fx/fy = base cells across the tile.
export function fbm(seed, fx, fy = fx, oct = 5, gain = 0.5) {
  const L = [];
  for (let o = 0; o < oct; o++) L.push(new Lattice(seed + o * 101, fx << o, fy << o));
  return (u, v) => {
    let amp = 0.5, sum = 0, norm = 0;
    for (let o = 0; o < oct; o++) {
      const l = L[o];
      sum += amp * l.at(u * l.px, v * l.py);
      norm += amp; amp *= gain;
    }
    return sum / norm;
  };
}

// Tileable Worley (F1, F2) on an n×n jittered grid.
export function worley(seed, n) {
  const r = rng(seed);
  const pts = new Float32Array(n * n * 2);
  for (let i = 0; i < n * n; i++) { pts[i * 2] = r(); pts[i * 2 + 1] = r(); }
  return (u, v) => {
    const x = u * n, y = v * n;
    const xi = Math.floor(x), yi = Math.floor(y);
    let f1 = 9, f2 = 9, id = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = xi + i, cy = yi + j;
      const wx = ((cx % n) + n) % n, wy = ((cy % n) + n) % n;
      const k = wy * n + wx;
      const dx = cx + pts[k * 2] - x, dy = cy + pts[k * 2 + 1] - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) { f2 = f1; f1 = d; id = k; } else if (d < f2) f2 = d;
    }
    return [f1, f2, id];
  };
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// Swatch mode: run a recipe at thumbnail size only (a few ms) instead of generating the full texture set.
let swatchSize = 0;
export function recipeSwatch(make, size = 72) {
  swatchSize = size;
  try { return make().swatch; } finally { swatchSize = 0; }
}
function buildSwatch(S, fn, normalStrength) {
  const o = { r: 0, g: 0, b: 0, h: 0, ro: 0.5, me: 0, ao: 1 };
  const H = new Float32Array(S * S), C = new Float32Array(S * S * 3);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    o.ro = 0.5; o.me = 0; o.ao = 1; o.h = 0;
    fn((x + 0.5) / S, 1 - (y + 0.5) / S, o);
    const i = y * S + x;
    H[i] = o.h; C[i * 3] = o.r * o.ao; C[i * 3 + 1] = o.g * o.ao; C[i * 3 + 2] = o.b * o.ao;
  }
  const c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d'), img = ctx.createImageData(S, S);
  const k = Math.min(0.35, 0.09 * normalStrength);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, xm = y * S + ((x + S - 1) % S), yp = ((y + S - 1) % S) * S + x;
    const sh = clamp01(1 + ((H[i] - H[xm]) + (H[i] - H[yp])) * k * 4) * 0.25 + 0.82;
    for (let ch = 0; ch < 3; ch++) img.data[i * 4 + ch] = clamp01(C[i * 3 + ch] * sh) * 255;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { swatch: c.toDataURL() };
}

// Core builder: fn(u, v, out) fills out = {r,g,b,h,ro,me,ao} (linear-ish 0..1 values; colour in sRGB).
function build(size, fn, { normalStrength = 2, aoFromHeight = 0.0 } = {}) {
  if (swatchSize) return buildSwatch(swatchSize, fn, normalStrength);
  const n = size * size;
  const col = new Uint8Array(n * 4), orm = new Uint8Array(n * 4), H = new Float32Array(n);
  const o = { r: 0, g: 0, b: 0, h: 0, ro: 0.5, me: 0, ao: 1 };
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      o.ro = 0.5; o.me = 0; o.ao = 1; o.h = 0;
      fn(u, v, o);
      const i = y * size + x, j = i * 4;
      col[j] = clamp01(o.r) * 255; col[j + 1] = clamp01(o.g) * 255; col[j + 2] = clamp01(o.b) * 255; col[j + 3] = 255;
      H[i] = o.h;
      orm[j] = clamp01(o.ao) * 255; orm[j + 1] = clamp01(o.ro) * 255; orm[j + 2] = clamp01(o.me) * 255; orm[j + 3] = 255;
    }
  }
  const nor = new Uint8Array(n * 4);
  const s = normalStrength * size / 512;
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size, yp = ((y + 1) % size) * size, yc = y * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size, xp = (x + 1) % size;
      const dx = (H[yc + xp] - H[yc + xm]) * s, dy = (H[yp + x] - H[ym + x]) * s;
      const l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const j = (yc + x) * 4;
      nor[j] = (-dx * l * 0.5 + 0.5) * 255; nor[j + 1] = (-dy * l * 0.5 + 0.5) * 255; nor[j + 2] = (l * 0.5 + 0.5) * 255; nor[j + 3] = 255;
      if (aoFromHeight > 0) {
        const avg = (H[yc + xp] + H[yc + xm] + H[yp + x] + H[ym + x]) * 0.25;
        const cav = clamp01(1 - Math.max(0, avg - H[yc + x]) * aoFromHeight);
        orm[j] = orm[j] * cav;
      }
    }
  }
  const mk = (data, srgb) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = textureSharpness();
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  // Small swatch for UI.
  const sw = document.createElement('canvas'); sw.width = sw.height = 64;
  const ctx = sw.getContext('2d'); const img = ctx.createImageData(64, 64);
  const step = size / 64;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const sj = ((Math.floor((63 - y) * step)) * size + Math.floor(x * step)) * 4, dj = (y * 64 + x) * 4;
    img.data[dj] = col[sj]; img.data[dj + 1] = col[sj + 1]; img.data[dj + 2] = col[sj + 2]; img.data[dj + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: mk(col, true), normalMap: mk(nor, false), ormMap: mk(orm, false), swatch: sw.toDataURL() };
}

const rgb = (o, r, g, b) => { o.r = r; o.g = g; o.b = b; };

// ---------- Recipes ----------
export const recipes = {
  concrete(size = 1024, { board = false, tone = 0.58 } = {}) {
    const big = fbm(11, 3, 3, 5), mid = fbm(12, 16, 16, 4), fine = fbm(13, 96, 96, 2), pores = fbm(14, 160, 160, 1);
    const grain = fbm(15, 3, 120, 3);
    const planks = 8;
    return build(size, (u, v, o) => {
      let c = tone + (big(u, v) - 0.5) * 0.22 + (mid(u, v) - 0.5) * 0.08 + (fine(u, v) - 0.5) * 0.05;
      let h = mid(u, v) * 0.6 + fine(u, v) * 0.4;
      let ro = 0.78 + (mid(u, v) - 0.5) * 0.2;
      const p = pores(u, v);
      if (p > (board ? 0.79 : 0.74)) { const k = smooth(board ? 0.79 : 0.74, 0.86, p); c -= 0.12 * k; h -= 1.0 * k; ro += 0.08 * k; }
      if (board) {
        const pv = v * planks, row = Math.floor(pv), fr = pv - row;
        c += (hash(row + 3) - 0.5) * 0.08;
        const g = grain(u, v + row * 0.13);
        c += (g - 0.5) * 0.09; h += g * 0.9;
        const seam = Math.min(fr, 1 - fr);
        if (seam < 0.025) { const k = 1 - seam / 0.025; h += 0.7 * k; c -= 0.05 * k; }
        // form-tie holes on every second seam
        if (row % 2 === 0) {
          const du = (((u * 4) % 1) - 0.5) * 0.25, dv = (fr - 0.5) / planks;
          const d = Math.sqrt(du * du + dv * dv);
          if (d < 0.007) { const k = 1 - d / 0.007; c -= 0.25 * k; h -= 1.5 * k; }
        }
      }
      rgb(o, c * 1.0, c * 0.985, c * 0.955);
      o.h = h; o.ro = ro;
    }, { normalStrength: board ? 3 : 1.6, aoFromHeight: 4 });
  },

  plaster(size = 512) {
    const a = fbm(21, 6, 6, 5), b = fbm(22, 48, 48, 3);
    return build(size, (u, v, o) => {
      const c = 0.88 + (a(u, v) - 0.5) * 0.035 + (b(u, v) - 0.5) * 0.02;
      rgb(o, c * 0.995, c * 0.985, c * 0.965);
      o.h = a(u, v) * 0.5 + b(u, v) * 0.5; o.ro = 0.86 + (b(u, v) - 0.5) * 0.08;
    }, { normalStrength: 0.9 });
  },

  // Plank floor / veneer. Planks run along u.
  wood(size = 1024, { light = [0.76, 0.62, 0.47], dark = [0.5, 0.37, 0.25], rows = 12, segs = 2, gap = 0.012, rough = 0.42, seed = 31, ring = 26 } = {}) {
    const grain = fbm(seed, 2, 40, 4), fine = fbm(seed + 1, 4, 220, 2), tone = fbm(seed + 2, 4, 4, 3);
    return build(size, (u, v, o) => {
      const pv = v * rows, row = Math.floor(pv), fr = pv - row;
      const off = hash(row * 7.3 + seed) ;
      const pu = u * segs + off, seg = Math.floor(pu), fu = pu - seg;
      const id = row * 17 + ((seg % segs) + segs) % segs;
      const pt = hash(id + seed * 3), ps = hash(id * 2.7 + 1);
      const g = grain(u, v + ps * 0.31);
      const rings = 0.5 + 0.5 * Math.sin((g * ring + ps * 6) * Math.PI);
      const t = clamp01(0.25 + rings * 0.35 + (fine(u, v + ps) - 0.5) * 0.5 + (pt - 0.5) * 0.5 + (tone(u, v) - 0.5) * 0.3);
      let r = mix(dark[0], light[0], t), gg = mix(dark[1], light[1], t), b = mix(dark[2], light[2], t);
      let h = rings * 0.25 + fine(u, v + ps) * 0.4;
      const edgeV = Math.min(fr, 1 - fr) / rows * size / size, edgeU = Math.min(fu, 1 - fu) / segs;
      const e = Math.min(edgeV, edgeU);
      if (e < gap / rows) { const k = 1 - e / (gap / rows); r *= 1 - 0.55 * k; gg *= 1 - 0.55 * k; b *= 1 - 0.55 * k; h -= 1.6 * k; }
      rgb(o, r, gg, b); o.h = h; o.ro = rough + (1 - rings) * 0.08 + (pt - 0.5) * 0.06;
    }, { normalStrength: 1.4, aoFromHeight: 3 });
  },

  marble(size = 1024, { base = [0.93, 0.93, 0.92], vein = [0.46, 0.47, 0.5], seed = 41 } = {}) {
    const t1 = fbm(seed, 3, 3, 6), t2 = fbm(seed + 1, 6, 6, 5), cloud = fbm(seed + 2, 4, 4, 4);
    return build(size, (u, v, o) => {
      const a = Math.abs(Math.sin((u * 2 + v * 3 + t1(u, v) * 5) * Math.PI));
      const b = Math.abs(Math.sin((u * 5 - v * 2 + t2(u, v) * 7) * Math.PI));
      const k = Math.pow(1 - a, 14) * 0.85 + Math.pow(1 - b, 30) * 0.5 + (cloud(u, v) - 0.5) * 0.12;
      const kk = clamp01(k);
      rgb(o, mix(base[0], vein[0], kk), mix(base[1], vein[1], kk), mix(base[2], vein[2], kk));
      o.h = -kk * 0.3; o.ro = 0.1 + kk * 0.08;
    }, { normalStrength: 0.4 });
  },

  terrazzo(size = 1024) {
    const W = worley(51, 48), W2 = worley(52, 110), base = fbm(53, 8, 8, 3);
    const pal = [[0.55, 0.53, 0.5], [0.25, 0.25, 0.26], [0.78, 0.62, 0.48], [0.9, 0.89, 0.86], [0.48, 0.55, 0.52]];
    return build(size, (u, v, o) => {
      const c0 = 0.86 + (base(u, v) - 0.5) * 0.04;
      let r = c0, g = c0 * 0.985, b = c0 * 0.96, h = 0;
      const [f1, f2, id] = W(u, v);
      if (f1 < 0.32 + hash(id) * 0.12 && f2 - f1 > 0.08) { const p = pal[Math.floor(hash(id * 3.1) * pal.length)]; [r, g, b] = p; h = 0.2; }
      const [g1, , id2] = W2(u, v);
      if (g1 < 0.22) { const p = pal[Math.floor(hash(id2 * 1.7) * pal.length)]; [r, g, b] = p; h = 0.15; }
      rgb(o, r, g, b); o.h = h; o.ro = 0.22;
    }, { normalStrength: 0.6 });
  },

  brick(size = 1024) {
    const n = fbm(61, 32, 32, 4), big = fbm(62, 4, 4, 3);
    const rows = 13, cols = 4, jt = 0.012;
    return build(size, (u, v, o) => {
      const pv = v * rows, row = Math.floor(pv), fv = pv - row;
      const pu = u * cols + (row % 2) * 0.5, col = Math.floor(pu), fu = pu - col;
      const id = row * 13 + ((col % cols) + cols) % cols;
      const t = hash(id), t2 = hash(id * 4.1);
      const edge = Math.min(Math.min(fv, 1 - fv) / rows, Math.min(fu, 1 - fu) / cols);
      const nn = n(u, v);
      if (edge < jt) {
        const m = 0.62 + (nn - 0.5) * 0.15; rgb(o, m, m * 0.97, m * 0.92); o.h = -1 + nn * 0.2; o.ro = 0.95;
      } else {
        const k = 0.75 + (nn - 0.5) * 0.35 + (big(u, v) - 0.5) * 0.2;
        rgb(o, (0.55 + t * 0.12) * k, (0.27 + t2 * 0.06) * k, (0.19 + t * 0.04) * k);
        o.h = nn * 0.5 + smooth(0, jt * 2.5, edge) * 0.5; o.ro = 0.86;
      }
    }, { normalStrength: 2.4, aoFromHeight: 3 });
  },

  pavers(size = 1024, { tiles = 4, tone = [0.78, 0.75, 0.69] } = {}) {
    const n = fbm(71, 24, 24, 4), speck = fbm(72, 200, 200, 1), big = fbm(73, 3, 3, 3);
    return build(size, (u, v, o) => {
      const pu = u * tiles, pv = v * tiles, ix = Math.floor(pu), iy = Math.floor(pv);
      const fu = pu - ix, fv = pv - iy, id = iy * 11 + ix;
      const e = Math.min(fu, 1 - fu, fv, 1 - fv);
      const t = (hash(id) - 0.5) * 0.08 + (n(u, v) - 0.5) * 0.1 + (big(u, v) - 0.5) * 0.1;
      let k = 1 + t;
      const s = speck(u, v); if (s > 0.7) k -= 0.12; if (s < 0.25) k += 0.05;
      if (e < 0.012) { rgb(o, 0.42, 0.41, 0.39); o.h = -1; o.ro = 0.95; return; }
      rgb(o, tone[0] * k, tone[1] * k, tone[2] * k); o.h = n(u, v) * 0.3 + smooth(0, 0.03, e) * 0.5; o.ro = 0.72 + (n(u, v) - 0.5) * 0.15;
    }, { normalStrength: 1.8, aoFromHeight: 2 });
  },

  grass(size = 1024) {
    const mid = fbm(81, 8, 8, 5), fine = fbm(82, 150, 150, 2), blade = fbm(83, 60, 300, 2), dry = fbm(84, 3, 3, 4);
    return build(size, (u, v, o) => {
      const m = mid(u, v), f = fine(u, v), b = blade(u + f * 0.02, v);
      const t = clamp01(m * 0.9 + (b - 0.5) * 0.7);
      let r = mix(0.12, 0.27, t), g = mix(0.18, 0.32, t), bb = mix(0.06, 0.12, t);
      const d = smooth(0.5, 0.72, dry(u, v));
      r = mix(r, 0.38, d * 0.55); g = mix(g, 0.35, d * 0.45); bb = mix(bb, 0.16, d * 0.45);
      const k = 0.7 + f * 0.55;
      rgb(o, r * k, g * k, bb * k); o.h = f * 0.6 + b * 0.4; o.ro = 0.93;
      o.ao = 0.75 + f * 0.25;
    }, { normalStrength: 3 });
  },

  brushed(size = 512) {
    const lines = fbm(91, 2, 300, 3), spots = fbm(92, 6, 6, 3);
    return build(size, (u, v, o) => {
      const l = lines(u, v), s = spots(u, v);
      const c = 0.92 + (l - 0.5) * 0.12;
      rgb(o, c, c, c); o.h = l * 0.5; o.ro = 0.3 + (l - 0.5) * 0.18 + (s - 0.5) * 0.08; o.me = 1;
    }, { normalStrength: 0.5 });
  },

  fabric(size = 512, { n = 96, base = [0.9, 0.88, 0.84] } = {}) {
    const slub = fbm(101, 4, 80, 3), tone = fbm(102, 6, 6, 3);
    return build(size, (u, v, o) => {
      const a = Math.sin(u * n * Math.PI * 2), b = Math.sin(v * n * Math.PI * 2);
      const over = (a * b > 0) ? Math.abs(a) : Math.abs(b);
      const s = slub(u, v), t = tone(u, v);
      const k = 0.85 + over * 0.12 + (s - 0.5) * 0.18 + (t - 0.5) * 0.06;
      rgb(o, base[0] * k, base[1] * k, base[2] * k); o.h = over * 0.6 + s * 0.2; o.ro = 0.92;
      o.ao = 0.8 + over * 0.2;
    }, { normalStrength: 1.6 });
  },

  leather(size = 512) {
    const W = worley(111, 40), n = fbm(112, 10, 10, 4);
    return build(size, (u, v, o) => {
      const [f1, f2] = W(u, v); const crease = smooth(0, 0.12, f2 - f1);
      const k = 0.85 + crease * 0.15 + (n(u, v) - 0.5) * 0.1;
      rgb(o, k, k, k); o.h = crease; o.ro = 0.48 + (1 - crease) * 0.15;
    }, { normalStrength: 1.2 });
  },

  mosaic(size = 512) {
    const n = fbm(121, 16, 16, 3);
    const cells = 24;
    return build(size, (u, v, o) => {
      const pu = u * cells, pv = v * cells, ix = Math.floor(pu), iy = Math.floor(pv), fu = pu - ix, fv = pv - iy;
      const e = Math.min(fu, 1 - fu, fv, 1 - fv);
      if (e < 0.07) { rgb(o, 0.86, 0.87, 0.86); o.h = -1; o.ro = 0.8; return; }
      const t = hash(iy * 31 + ix);
      const k = 0.85 + (n(u, v) - 0.5) * 0.1;
      rgb(o, mix(0.42, 0.6, t) * k * 0.6, mix(0.68, 0.82, t) * k, mix(0.78, 0.9, t) * k); o.h = smooth(0.07, 0.15, e) * 0.6; o.ro = 0.12;
    }, { normalStrength: 2 });
  },

  zinc(size = 512) {
    const n = fbm(131, 6, 6, 4), streak = fbm(132, 30, 2, 3);
    const seams = 6;
    return build(size, (u, v, o) => {
      const fu = (u * seams) % 1; const e = Math.min(fu, 1 - fu);
      const c = 0.55 + (n(u, v) - 0.5) * 0.08 + (streak(u, v) - 0.5) * 0.06;
      rgb(o, c * 0.97, c, c * 1.01);
      o.h = e < 0.02 ? 1 : 0; o.ro = 0.48 + (n(u, v) - 0.5) * 0.12; o.me = 0.9;
    }, { normalStrength: 4 });
  },

  foliage(size = 512, { a = [0.08, 0.18, 0.05], b = [0.24, 0.36, 0.1] } = {}) {
    const W = worley(141, 34), n = fbm(142, 8, 8, 4);
    return build(size, (u, v, o) => {
      const [f1, f2, id] = W(u, v);
      const t = clamp01(hash(id) * 0.7 + n(u, v) * 0.5);
      const shade = 0.55 + smooth(0, 0.35, f2 - f1) * 0.45;
      rgb(o, mix(a[0], b[0], t) * shade, mix(a[1], b[1], t) * shade, mix(a[2], b[2], t) * shade);
      o.h = 1 - f1; o.ro = 0.62 + (1 - shade) * 0.3; o.ao = shade;
    }, { normalStrength: 3 });
  },

  bark(size = 512) {
    const n = fbm(151, 6, 1, 5), f = fbm(152, 40, 8, 3);
    return build(size, (u, v, o) => {
      const r = Math.abs(Math.sin((u * 18 + n(u, v) * 4) * Math.PI));
      const k = 0.5 + r * 0.4 + (f(u, v) - 0.5) * 0.3;
      rgb(o, 0.34 * k, 0.28 * k, 0.22 * k); o.h = r; o.ro = 0.9;
    }, { normalStrength: 3, aoFromHeight: 3 });
  },

  waterNormal(size = 512) {
    const a = fbm(161, 4, 6, 5), b = fbm(162, 9, 7, 4);
    return build(size, (u, v, o) => {
      rgb(o, 1, 1, 1); o.h = a(u, v) * 0.6 + b(u, v) * 0.4; o.ro = 0.03;
    }, { normalStrength: 5 });
  },
};

// Abstract painting for interior artwork (canvas 2D, sRGB).
export function paintingTexture(seed, w = 512, h = 640) {
  const r = rng(seed);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const pals = [
    ['#d9cfbf', '#b4532a', '#2d3a4a', '#e2a33c', '#6f7c6a'],
    ['#ece6da', '#1f2d3d', '#8aa1a6', '#c8693c', '#2b2b28'],
    ['#efe8dc', '#53624f', '#a8775a', '#23303b', '#d8b46a'],
  ];
  const p = pals[Math.floor(r() * pals.length)];
  x.fillStyle = p[0]; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 5; i++) {
    x.globalAlpha = 0.75 + r() * 0.25;
    x.fillStyle = p[1 + Math.floor(r() * 4)];
    const bw = w * (0.5 + r() * 0.4), bh = h * (0.12 + r() * 0.3);
    const bx = (w - bw) / 2 + (r() - 0.5) * 30, by = r() * (h - bh);
    x.filter = 'blur(3px)';
    x.fillRect(bx, by, bw, bh);
  }
  x.filter = 'none'; x.globalAlpha = 0.06;
  for (let i = 0; i < 4000; i++) { x.fillStyle = r() > 0.5 ? '#000' : '#fff'; x.fillRect(r() * w, r() * h, 1 + r() * 2, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = textureSharpness();
  return t;
}

// Render a texture's source to a dataURL thumbnail (for the material editor slots).
const thumbs = new WeakMap();
export function textureThumb(tex, size = 56) {
  const key = tex && (tex.source || tex);
  if (key && thumbs.has(key)) return thumbs.get(key);
  const url = makeThumb(tex, size);
  if (key && url) thumbs.set(key, url);
  return url;
}
function makeThumb(tex, size) {
  try {
    const img = tex && (tex.userData?.shineSrc || tex.image); if (!img) return null; // a shine map shows the picture as given
    const c = document.createElement('canvas'); c.width = c.height = size;
    const ctx = c.getContext('2d');
    if (img.data && img.width) {
      const tmp = document.createElement('canvas'); tmp.width = img.width; tmp.height = img.height;
      const d = new ImageData(new Uint8ClampedArray(img.data.buffer.slice(0)), img.width, img.height);
      tmp.getContext('2d').putImageData(d, 0, 0);
      if (!tex.userData?.topFirst) { ctx.translate(0, size); ctx.scale(1, -1); } // most data textures run bottom row first
      ctx.drawImage(tmp, 0, 0, size, size);
    } else {
      ctx.drawImage(img, 0, 0, size, size);
    }
    return c.toDataURL();
  } catch (e) { return null; }
}
