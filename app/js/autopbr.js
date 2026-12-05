// Auto-enhance materials: most exported models carry only a colour (and often wrong metal / roughness values), so
// relief, metal reflections and light scattering never show. On load, each material is looked at and given what it
// is missing:
//  · a normal map and a roughness map worked out from its colour map (bumps from the texture's light and dark
//    detail; crevices rougher than raised parts),
//  · a fine surface grain for plain plaster, render and paint, so raking light shows texture,
//  · real metal settings for materials named as metals (chrome, stainless, brass…), with a brushed sheen
//    (anisotropy) where it suits,
//  · subsurface scattering / translucency for leaves, marble, porcelain, fabric and skin, and sheen for fabrics.
// Everything is ordinary material settings afterwards: each can be changed or removed in Materials, and the
// switch in Materials turns the whole pass off (restoring the materials as they were in the file).
import * as THREE from 'three';
import { textureSharpness } from './textures.js';
import { toPhysical, patchEx, exOf, uvMetres, applyUV, UV_DEF, applyPreset } from './materials.js';

const GEN_SIZE = 512;          // generated maps are at most this wide
const cache = new Map();       // source texture uuid -> { normal, rough }
let grainTex = null;

// ---------- Classifying by name ----------
const M = (re, s) => re.test(s);
function classify(m) {
  const n = (m.name || '').toLowerCase().replace(/[_\-.]+/g, ' ');
  const out = {};
  // Water bodies: pools, ponds, the sea (not waterproofing, pool decks and the like).
  if (/\bwater\b|\bpool\b|\bpond\b|\blake\b|\bsea\b|\bocean\b|\briver\b/.test(n) && !/waterproof|watercolou?r|tank|heater|pipe|tap|deck|coping|tile|edge|fence|house|side|table|ladder|light|seal|sealant|blue|green|grey|gray/.test(n) && !m.map) return { water: true };
  // Glazing exported as a plain see-through colour: it has no reflection that grows with the viewing angle.
  if (/glass|glaz|window pane/.test(n) && !/frame|mirror|fibre|fiber|wool/.test(n) && !(m.transmission > 0) && !m.map) return { glass: true, frosted: /frost|etched|obscure|opal|satin|sandblast/.test(n) };
  if (/glass|glaz|window pane|mirror|water/.test(n) || m.transmission > 0 || (m.transparent && m.opacity < 0.6)) return { skip: true };
  // Metals: [pattern, roughness, anisotropy]
  // [pattern, roughness, anisotropy, colour when the file's colour is a plain grey or white]
  const metals = [[/chrome|polished steel|mirror steel/, 0.06, 0], [/stainless|brushed/, 0.3, 0.55], [/nickel/, 0.2, 0], [/alumin/, 0.32, 0.35], [/brass/, 0.28, 0.3, '#d6b16a'], [/copper/, 0.3, 0.2, '#d08a62'], [/bronze/, 0.38, 0.15, '#a98451'], [/gold/, 0.22, 0, '#e6c66e'], [/zinc|galvan/, 0.42, 0], [/cast iron|iron|corten|weathering steel/, 0.6, 0], [/\bsteel\b/, 0.32, 0.3], [/\bmetal\b|metallic|\brims?\b/, 0.3, 0.2]];
  if (!/paint|plastic|powder|coat|metal effect/.test(n)) for (const [re, r, an, tint] of metals) if (M(re, n)) { out.metal = { roughness: r, anisotropy: an, tint }; break; }
  if (/leaf|leaves|foliage|palm|bush|hedge|shrub|plant|tree(?! ?trunk)|fern|ivy|flower/.test(n) && !/trunk|bark|pot|planter/.test(n)) out.sss = { sss: 0.25, soft: 0.6, trans: 0.9, sssColor: '#c9e27a', thick: 0.004 };
  else if (/marble|onyx|alabaster|quartz/.test(n)) out.sss = { sss: 0.35, soft: 0.6, trans: 0.08, sssColor: '#fff3e2', thick: 0.03 };
  else if (/porcelain|ceramic|bone china/.test(n)) out.sss = { sss: 0.22, soft: 0.5, trans: 0.04, sssColor: '#fff8ef', thick: 0.02 };
  else if (/curtain|sheer|voile|lampshade|paper/.test(n)) out.sss = { sss: 0.3, soft: 0.8, trans: 1.0, sssColor: '#fff1dc', thick: 0.006 };
  else if (/wax|candle|soap/.test(n)) out.sss = { sss: 0.6, soft: 0.7, trans: 0.3, sssColor: '#ffd9a8', thick: 0.03 };
  else if (/skin|person|people|human|girl|woman|myriam|average man|\bman\b|\bmen\b|head|face|body/.test(n) && !/handle|door/.test(n)) out.sss = { sss: 0.4, soft: 0.55, trans: 0.06, sssColor: '#ff9b7d', thick: 0.02 };
  if (/fabric|textile|linen|velvet|wool|carpet|\brug\b|upholster|cushion|sofa|couch|cloth|curtain|felt|towel/.test(n)) out.sheen = /velvet/.test(n) ? 0.9 : 0.55;
  if (/lacquer|gloss|varnish|polished|piano/.test(n) && !out.metal) out.coat = 0.6;
  else if (/floorboard|parquet|timber floor|wood floor|floor tile|tile/.test(n) && !out.metal) out.coat = 0.18;
  // Grain for plain surfaces (no colour map): strength by finish.
  if (/stucco|render|plaster|roughcast|concrete|cement|stone|brick|block/.test(n)) out.grain = 0.45;
  else if (/weatherboard|cladding|board|timber|wood/.test(n)) out.grain = 0.18;
  else if (/paint|wall|ceiling/.test(n)) out.grain = 0.1;
  else out.grain = 0.12;
  return out;
}

// ---------- Generated maps ----------
// Separable box blur with wrap-around (textures tile).
function blur(src, w, h, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), d = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w; let s = 0;
    for (let k = -r; k <= r; k++) s += src[row + ((k % w) + w) % w];
    for (let x = 0; x < w; x++) { tmp[row + x] = s / d; s += src[row + (x + r + 1) % w] - src[row + ((x - r) % w + w) % w]; }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[(((k % h) + h) % h) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = s / d; s += tmp[((y + r + 1) % h) * w + x] - tmp[(((y - r) % h + h) % h) * w + x]; }
  }
  return out;
}
// Height from a colour texture. A photo's brightness is mostly the light that fell on it, not its height, so
// reading bright as raised puts bumps half a bump out of place and fights the shading already in the picture.
// What a photo does show reliably is its dark detail: grout, joints, grain lines, pores and cracks. So only what
// is darker than its surroundings (at a middle scale; fine pixel noise and broad shading both removed) becomes
// recessed, the rest stays level. The depth follows the texture's own contrast: a near-plain picture stays flat.
function heightOf(img) {
  const iw = img.width || img.videoWidth, ih = img.height || img.videoHeight;
  if (!iw || !ih) return null;
  const k = Math.min(1, GEN_SIZE / Math.max(iw, ih)), w = Math.max(8, Math.round(iw * k)), h = Math.max(8, Math.round(ih * k));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, w, h);
  const px = x.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
  for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = (0.2126 * px[j] + 0.7152 * px[j + 1] + 0.0722 * px[j + 2]) / 255;
  const S = Math.max(w, h);
  const base = blur(L, w, h, Math.max(3, Math.round(S / 24)));   // the surroundings (broad shading goes with it)
  const fine = blur(L, w, h, Math.max(1, Math.round(S / 400)));  // pixel noise smoothed out
  let H = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) { const d = fine[i] - base[i]; H[i] = d < 0 ? d : d * 0.15; } // dark: recessed; bright: almost level
  H = blur(H, w, h, 1);
  let s2 = 0; for (let i = 0; i < H.length; i++) s2 += H[i] * H[i];
  // Depth by the texture's own contrast, compressed: strong joints read clearly, faint mottling barely at all.
  const sd = Math.sqrt(s2 / H.length), gain = Math.min(1 / 0.05, 1 / Math.max(sd, 1e-4)) * Math.min(1, sd / 0.04);
  for (let i = 0; i < H.length; i++) { const x = H[i] * gain; H[i] = 2.2 * Math.tanh(x / 2.2); }
  return { H, w, h };
}
// Normal map (tangent space, OpenGL convention) and roughness map from a height field. flipY: the texture's own
// setting (glTF textures are not flipped, so image rows run along +v).
function mapsFromHeight({ H, w, h }, flipY, depth = 2.2) {
  const n = new Uint8ClampedArray(w * h * 4), r = new Uint8ClampedArray(w * h * 4);
  const at = (x, y) => H[((y + h) % h) * w + ((x + w) % w)];
  const sv = flipY ? -1 : 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Sobel slopes along u (columns) and v (rows, sign by flipY).
    const du = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 8;
    const dv = sv * (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / 8;
    let nx = -du * depth / 3, ny = -dv * depth / 3, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * w + x) * 4;
    n[i] = (nx * 0.5 + 0.5) * 255; n[i + 1] = (ny * 0.5 + 0.5) * 255; n[i + 2] = (nz * 0.5 + 0.5) * 255; n[i + 3] = 255;
    // The roughness map scales the material's roughness: crevices (dirt-filled) stay at it, the level surface
    // is a touch glossier.
    const g = 0.9 + 0.1 * Math.min(1, Math.max(0, -at(x, y)) / 1.2);
    r[i] = r[i + 1] = r[i + 2] = Math.round(Math.max(0.55, Math.min(1, g)) * 255); r[i + 3] = 255;
  }
  const tex = (data) => { const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat); t.userData.topFirst = true; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
  return { normal: tex(n), rough: tex(r) };
}
// Same placement as the colour map (repeat, offset, rotation, wrap, UV set), so relief lines up with the picture.
function follow(t, src) {
  t.wrapS = src.wrapS; t.wrapT = src.wrapT; t.flipY = false;
  t.repeat.copy(src.repeat); t.offset.copy(src.offset); t.center.copy(src.center); t.rotation = src.rotation;
  t.matrixAutoUpdate = src.matrixAutoUpdate; if (!src.matrixAutoUpdate) t.matrix.copy(src.matrix);
  t.channel = src.channel ?? 0; t.anisotropy = textureSharpness();
  t.userData.generated = true;
  return t;
}
// The data textures are laid out top row first, as the image was read.
export function generateFrom(map) {
  if (!map?.image) return null;
  const hit = cache.get(map.uuid); if (hit) return hit;
  let hf; try { hf = heightOf(map.image); } catch (e) { return null; } // e.g. a texture that cannot be read back
  if (!hf) return null;
  const res = mapsFromHeight(hf, !!map.flipY);
  follow(res.normal, map); follow(res.rough, map);
  // A flipped source puts its first image row at v = 1; upload ours the same way so they line up.
  res.normal.flipY = res.rough.flipY = !!map.flipY;
  cache.set(map.uuid, res);
  return res;
}
// A small tileable grain (soft bumps over finer speckle) for surfaces with no colour map.
function grain() {
  if (grainTex) return grainTex;
  const S = 256, H = new Float32Array(S * S);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [cells, amp] of [[8, 1], [16, 0.6], [32, 0.4], [64, 0.25], [128, 0.15]]) {
    const g = new Float32Array(cells * cells).map(() => rnd() * 2 - 1), c = S / cells;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const gx = x / c, gy = y / c, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const v = (i, j) => g[((j + cells) % cells) * cells + ((i + cells) % cells)];
      H[y * S + x] += amp * ((v(x0, y0) * (1 - sx) + v(x0 + 1, y0) * sx) * (1 - sy) + (v(x0, y0 + 1) * (1 - sx) + v(x0 + 1, y0 + 1) * sx) * sy);
    }
  }
  let s2 = 0; for (const v of H) s2 += v * v; const sd = Math.sqrt(s2 / H.length);
  for (let i = 0; i < H.length; i++) H[i] /= sd;
  const res = mapsFromHeight({ H, w: S, h: S }, false, 1.6);
  for (const t of [res.normal, res.rough]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = textureSharpness(); t.userData.generated = true; t.userData.grain = true; }
  grainTex = res;
  return res;
}

// ---------- The pass ----------
export class AutoPBR {
  constructor(viewer) { this.v = viewer; this.orig = new Map(); /* enhanced -> as loaded */ }

  // Enhances every material of the model. onProgress(done, total). Returns the number changed.
  async run(onProgress) {
    const model = this.v.model; if (!model) return 0;
    const mats = new Map();
    model.traverse((o) => { if (!o.isMesh || o.userData.prop || o.userData.plantLeaf === false || [].concat(o.material).some((m) => m?.userData?.noEdit)) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) { if (!m || !m.isMeshStandardMaterial || m.userData.auto) continue; if (!mats.has(m)) mats.set(m, []); mats.get(m).push(o); } });
    let i = 0, changed = 0, t0 = performance.now();
    for (const [m, meshes] of mats) {
      i++;
      const e = this.enhance(m, meshes);
      if (e) { changed++; this.swap(m, e); }
      if (performance.now() - t0 > 30) { onProgress?.(i, mats.size); await new Promise((r) => setTimeout(r, 0)); t0 = performance.now(); }
    }
    this.v.shadowsDirty?.(); this.v.requestRender(3);
    return changed;
  }
  swap(a, b) {
    this.v.model.traverse((o) => {
      if (!o.isMesh) return;
      if (Array.isArray(o.material)) { if (o.material.includes(a)) o.material = o.material.map((m) => (m === a ? b : m)); }
      else if (o.material === a) o.material = b;
    });
    this.orig.set(b, a);
  }
  // A new material with what this one is missing, or null when nothing applies.
  enhance(src, meshes) {
    const c = classify(src);
    if (c.skip) return null;
    if (c.water || c.glass) {
      const m = src.isMeshPhysicalMaterial ? src.clone() : toPhysical(src);
      let ud = {}; try { ud = JSON.parse(JSON.stringify(src.userData || {})); } catch (e) { ud = { ...src.userData }; }
      m.userData = { ...ud, auto: true }; delete m.userData.fastGlass;
      if (c.water) {
        const name = m.name;
        applyPreset(m, /pond|lake|river/i.test(name) ? 'waterPond' : /sea|ocean/i.test(name) ? 'waterSea' : 'water');
        m.name = name; m.userData.autoNotes = ['water'];
      } else {
        // The file's colour becomes the pane's tint: the more opaque it was, the stronger.
        const k = src.transparent ? THREE.MathUtils.clamp(src.opacity * 1.3, 0.12, 0.85) : 0.3;
        m.color.copy(new THREE.Color('#ffffff').lerp(src.color, k));
        Object.assign(m, { transmission: 1, opacity: 1, transparent: false, metalness: 0, roughness: c.frosted ? 0.45 : Math.min(src.roughness ?? 0.05, 0.05), ior: 1.52, thickness: 0.012, depthWrite: true });
        m.userData.glass = true; m.userData.autoNotes = ['glass'];
        patchEx(m);
      }
      m.needsUpdate = true;
      return m;
    }
    const needPhysical = c.metal?.anisotropy || c.sheen || c.coat;
    const m = needPhysical && !src.isMeshPhysicalMaterial ? toPhysical(src) : src.clone();
    let ud = {}; try { ud = JSON.parse(JSON.stringify(src.userData || {})); } catch (e) { ud = { ...src.userData }; }
    m.userData = { ...ud, auto: true };
    const notes = [];
    // Relief and roughness (not on vehicles: their paint is smooth; not on metals, which get their own finish).
    const vehicle = meshes.some((o) => o.userData.dmgCar !== undefined);
    // No made-up relief on people and animals (their skin and clothes are photos and paint), on leaves and other
    // cut-out pictures, or on anything printed: art, posters, screens, labels, signs, books.
    const figure = meshes.some((o) => o.userData.dmgFig);
    const n = (m.name || '').toLowerCase().replace(/[_\-.]+/g, ' ');
    const cutout = m.alphaTest > 0 || /leaf|leaves|foliage|bush|hedge|shrub|plant|palm|fern|ivy|flower|grass|tree(?! ?trunk)/.test(n);
    const printed = /\bart\b|artwork|canvas|poster|print|picture|photo|screen|display|monitor|\btv\b|label|sign|logo|decal|sticker|book|text|wallpaper|\bmap\b|painting/.test(n);
    if (!m.normalMap && !m.bumpMap && !vehicle && !figure && !cutout && !printed && !(c.metal && !m.map)) {
      const hasUV = meshes.some((o) => o.geometry.attributes.uv);
      if (m.map && hasUV) {
        const g = generateFrom(m.map);
        if (g) { m.normalMap = g.normal; m.normalScale.set(0.6, 0.6); if (!m.roughnessMap) m.roughnessMap = g.rough; notes.push('relief', 'roughness'); }
      } else if (hasUV && c.grain > 0) {
        const g = grain();
        m.normalMap = g.normal.clone(); m.normalMap.userData = { generated: true, grain: true }; m.normalMap.needsUpdate = true;
        m.normalScale.set(c.grain, c.grain);
        // About 40 cm per repeat, measured on the surface.
        const uvm = uvMetres(meshes);
        if (uvm > 0) { m.userData.uvm = uvm; m.userData.uv = { ...UV_DEF, tile: 0.4 }; applyUV(m); }
        notes.push('grain');
      }
    }
    if (c.metal) {
      // Keep a file value that is already a glossy metal; otherwise use the finish's roughness.
      const wasMetal = src.metalness > 0.5 && src.roughness < c.metal.roughness;
      m.metalness = 1;
      if (!wasMetal) m.roughness = c.metal.roughness;
      // Metal colour is its reflectance: very dark exports would look black, so lift them to a steel grey.
      const hsl = {}; m.color.getHSL(hsl);
      if (c.metal.tint && !m.map && hsl.s < 0.2) m.color.set(c.metal.tint);
      else if (!m.map && hsl.l < 0.35) m.color.setHSL(hsl.h, hsl.s, 0.62);
      // Brushing follows the texture coordinates, so only where they really run across the surface.
      if (m.isMeshPhysicalMaterial && c.metal.anisotropy && uvMetres(meshes) > 0) { m.anisotropy = c.metal.anisotropy; m.anisotropyRotation = 0; }
      // A mirror-like metal shows every speck of a relief worked out from a photo: keep it faint.
      if (m.normalMap?.userData.generated) m.normalScale.multiplyScalar(0.35);
      notes.push('metal');
    }
    if (c.sheen && m.isMeshPhysicalMaterial) { m.sheen = c.sheen; m.sheenRoughness = 0.6; m.sheenColor.set('#ffffff'); notes.push('sheen'); }
    if (c.coat && m.isMeshPhysicalMaterial) { m.clearcoat = c.coat; m.clearcoatRoughness = 0.15; notes.push('clear coat'); }
    if (c.sss) { m.userData.ex = { ...exOf(m), ...c.sss }; if (c.sss.trans > 0.5 && m.side === THREE.FrontSide && /leaf|leaves|foliage|palm|bush|hedge|plant|tree|curtain|sheer/i.test(m.name)) m.side = THREE.DoubleSide; notes.push('subsurface'); }
    if (!notes.length) { m.dispose(); return null; }
    m.userData.autoNotes = notes;
    if (c.sss) patchEx(m);
    m.needsUpdate = true;
    return m;
  }
  // Puts the materials back as they were in the file (those not edited since; edited ones keep their edits).
  revert() {
    if (!this.v.model) return 0;
    let n = 0;
    for (const [e, o] of this.orig) {
      let used = false;
      this.v.model.traverse((x) => { if (!x.isMesh) return; const arr = Array.isArray(x.material) ? x.material : [x.material]; if (arr.includes(e)) used = true; });
      if (!used) continue;
      this.v.model.traverse((x) => {
        if (!x.isMesh) return;
        if (Array.isArray(x.material)) { if (x.material.includes(e)) x.material = x.material.map((m) => (m === e ? o : m)); }
        else if (x.material === e) x.material = o;
      });
      n++;
    }
    this.orig.clear();
    this.v.shadowsDirty?.(); this.v.requestRender(3);
    return n;
  }
  forget() { this.orig.clear(); }
}
