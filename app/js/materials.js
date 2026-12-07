// Architectural PBR material library and the material extensions used by the editor:
// per-material reflection strength, subsurface scattering / translucency, texture placement and fast glass.
import * as THREE from 'three';
import { recipes, recipeSwatch, textureSharpness } from './textures.js';

const DEG = Math.PI / 180;
const sets = new Map(), swatches = new Map();
const setDefs = {
  concrete: (s = 1024) => recipes.concrete(s),
  concreteBoard: (s = 1024) => recipes.concrete(s, { board: true, tone: 0.6 }),
  plaster: (s = 512) => recipes.plaster(s),
  oak: (s = 1024) => recipes.wood(s),
  walnut: (s = 1024) => recipes.wood(s, { light: [0.45, 0.3, 0.2], dark: [0.2, 0.12, 0.07], rows: 6, segs: 1, gap: 0.006, seed: 37, rough: 0.4 }),
  cedar: (s = 1024) => recipes.wood(s, { light: [0.64, 0.45, 0.31], dark: [0.38, 0.24, 0.15], rows: 14, segs: 1, gap: 0.05, seed: 33, rough: 0.7, ring: 14 }),
  marble: (s = 1024) => recipes.marble(s),
  terrazzo: (s = 1024) => recipes.terrazzo(s),
  brick: (s = 1024) => recipes.brick(s),
  pavers: (s = 1024) => recipes.pavers(s, { tone: [0.7, 0.67, 0.61] }),
  grass: (s = 1024) => recipes.grass(s),
  brushed: (s = 512) => recipes.brushed(s),
  linen: (s = 512) => recipes.fabric(s, { n: 110, base: [0.86, 0.84, 0.8] }),
  wool: (s = 512) => recipes.fabric(s, { n: 60, base: [0.9, 0.9, 0.9] }),
  leather: (s = 512) => recipes.leather(s),
  mosaic: (s = 512) => recipes.mosaic(s),
  zinc: (s = 512) => recipes.zinc(s),
  foliage: (s = 512) => recipes.foliage(s),
  foliageDark: (s = 512) => recipes.foliage(s, { a: [0.05, 0.12, 0.05], b: [0.14, 0.24, 0.09] }),
  bark: (s = 512) => recipes.bark(s),
  water: (s = 512) => recipes.waterNormal(s),
};
// Texture sets kept as picture files (tex/<folder>: color.jpg, normal.jpg, orm.jpg = occlusion, roughness and
// metalness in red, green and blue, thumb.jpg). Fetched the first time one is used.
const fileSets = { ground054: 'tex/ground054/', rock058: 'tex/rock058/', woodfloor007: 'tex/woodfloor007/', woodfloor051: 'tex/woodfloor051/', leaking012: 'tex/leaking012/', pavingstones128: 'tex/pavingstones128/', bricks060: 'tex/bricks060/', metal041b: 'tex/metal041b/', bricks066: 'tex/bricks066/', pavingstones152: 'tex/pavingstones152/', pavingstones146: 'tex/pavingstones146/', bricks058: 'tex/bricks058/' };
const waiting = new Map(); // picture still loading -> the copies of its texture to refresh when it arrives
function fileSet(dir) {
  const mk = (file, srgb) => {
    const t = new THREE.Texture(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = textureSharpness();
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    waiting.set(t.source, []);
    t.userData.ready = new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        t.image = img; t.needsUpdate = true;
        for (const c of waiting.get(t.source) || []) c.needsUpdate = true;
        waiting.delete(t.source); window.__viewer?.requestRender?.(2); res(true);
      };
      img.onerror = () => { waiting.delete(t.source); res(false); };
      img.src = dir + file;
    });
    return t;
  };
  return { map: mk('color.jpg', true), normalMap: mk('normal.jpg', false), ormMap: mk('orm.jpg', false), swatch: dir + 'thumb.jpg' };
}
// Full texture set (albedo, normal, ORM): generated on first use and cached. Takes 0.1-1 s on the CPU.
export function getSet(key) {
  if (!sets.has(key)) sets.set(key, fileSets[key] ? fileSet(fileSets[key]) : setDefs[key]());
  return sets.get(key);
}
// The same, waiting for a set kept as files to arrive. False when a picture could not be fetched.
export async function readySet(key) {
  const s = getSet(key);
  const ok = await Promise.all([s.map, s.normalMap, s.ormMap].map((t) => t?.userData.ready ?? true));
  return ok.every(Boolean);
}
export const hasSet = (key) => sets.has(key) && ![sets.get(key).map, sets.get(key).normalMap].some((t) => t && waiting.has(t.source));
// Thumbnail only: a few milliseconds, never builds the full set.
export function getSwatch(key) {
  if (fileSets[key]) return fileSets[key] + 'thumb.jpg';
  if (sets.has(key)) return sets.get(key).swatch;
  if (!swatches.has(key)) swatches.set(key, recipeSwatch(() => setDefs[key]()));
  return swatches.get(key);
}
export const setKeys = Object.keys(setDefs);

// tile = real-world size of one texture repeat in metres.
// sss = subsurface scattering / translucency parameters (see EX_DEF).
export const PRESETS = [
  { id: 'concrete', name: 'Polished concrete', group: 'Masonry', set: 'concrete', tile: 2.4, p: { roughness: 0.75 } },
  { id: 'concreteBoard', name: 'Board-formed concrete', group: 'Masonry', set: 'concreteBoard', tile: 2.4, p: { roughness: 1 } },
  { id: 'brick', name: 'Clay brick', group: 'Masonry', set: 'brick', tile: 1.0, p: { roughness: 1 } },
  { id: 'stonePavers', name: 'Grey stone pavers', group: 'Masonry', set: 'pavingstones128', tile: 2.0, p: { roughness: 1 } },
  { id: 'brickWhite', name: 'Whitewashed brick', group: 'Masonry', set: 'bricks060', tile: 1.2, p: { roughness: 1 } },
  { id: 'brickCharcoal', name: 'Charcoal brick', group: 'Masonry', set: 'bricks058', tile: 1.3, p: { roughness: 1 } },
  { id: 'blockGrey', name: 'Grey concrete blocks', group: 'Masonry', set: 'bricks066', tile: 1.8, p: { roughness: 1 } },
  { id: 'paversBrickOld', name: 'Old brick pavers', group: 'Masonry', set: 'pavingstones152', tile: 1.5, p: { roughness: 1 } },
  { id: 'paversSandstone', name: 'Sandstone pattern pavers', group: 'Masonry', set: 'pavingstones146', tile: 2.0, p: { roughness: 1 } },
  { id: 'pavers', name: 'Limestone pavers', group: 'Masonry', set: 'pavers', tile: 2.4, p: { roughness: 1 } },
  { id: 'rockFace', name: 'Rough rock face', group: 'Stone', set: 'rock058', tile: 2.2, p: { roughness: 1 } },
  { id: 'terrazzo', name: 'Terrazzo', group: 'Masonry', set: 'terrazzo', tile: 1.2, p: { roughness: 1 }, x: { clearcoat: 0.3, clearcoatRoughness: 0.2 } },
  { id: 'mosaic', name: 'Pool mosaic', group: 'Masonry', set: 'mosaic', tile: 0.6, p: { roughness: 1 } },
  { id: 'marble', name: 'Carrara marble', group: 'Stone', set: 'marble', tile: 1.6, p: { roughness: 1 }, x: { clearcoat: 0.4, clearcoatRoughness: 0.08 }, sss: { sss: 0.35, soft: 0.6, trans: 0.1, sssColor: '#fff4e6', thick: 0.03 } },
  { id: 'onyx', name: 'Honey onyx (backlit)', group: 'Stone', set: 'marble', tile: 1.2, p: { color: '#e9c48c', roughness: 1 }, x: { clearcoat: 0.5, clearcoatRoughness: 0.06 }, sss: { sss: 0.8, soft: 0.7, trans: 0.8, sssColor: '#ff9d45', thick: 0.04 } },
  { id: 'plaster', name: 'White plaster', group: 'Finishes', set: 'plaster', tile: 2.0, p: { roughness: 1 } },
  { id: 'paintMatte', name: 'Matte paint', group: 'Finishes', set: 'plaster', tile: 2.0, p: { color: '#c9c4bb', roughness: 1 } },
  { id: 'lacquer', name: 'Gloss lacquer', group: 'Finishes', set: null, p: { color: '#efece6', roughness: 0.25 }, x: { clearcoat: 1, clearcoatRoughness: 0.05 } },
  { id: 'paperShade', name: 'Paper lampshade', group: 'Finishes', set: 'plaster', tile: 0.6, p: { color: '#f4ebdc', roughness: 1, side: THREE.DoubleSide }, sss: { sss: 0.5, soft: 0.8, trans: 1.6, sssColor: '#ffd9a8', thick: 0.005 } },
  { id: 'rubber', name: 'Black rubber', group: 'Finishes', set: null, p: { color: '#151515', roughness: 0.8 } },
  { id: 'emissive', name: 'Light diffuser', group: 'Finishes', set: null, p: { color: '#ffffff', roughness: 0.6, emissive: '#fff1dc', emissiveIntensity: 6 } },
  { id: 'oak', name: 'Oak floorboards', group: 'Timber', set: 'oak', tile: 2.4, p: { roughness: 1 }, x: { clearcoat: 0.25, clearcoatRoughness: 0.25 } },
  { id: 'walnut', name: 'Walnut veneer', group: 'Timber', set: 'walnut', tile: 1.2, p: { roughness: 1 }, x: { clearcoat: 0.35, clearcoatRoughness: 0.2 } },
  { id: 'cedar', name: 'Cedar battens', group: 'Timber', set: 'cedar', tile: 1.5, p: { roughness: 1 } },
  { id: 'floorHerring', name: 'Herringbone parquet', group: 'Timber', set: 'woodfloor007', tile: 2.0, p: { roughness: 1 }, x: { clearcoat: 0.3, clearcoatRoughness: 0.22 } },
  { id: 'floorPlank', name: 'Wide plank floor', group: 'Timber', set: 'woodfloor051', tile: 2.4, p: { roughness: 1 }, x: { clearcoat: 0.25, clearcoatRoughness: 0.25 } },
  { id: 'charred', name: 'Charred timber', group: 'Timber', set: 'cedar', tile: 1.5, p: { color: '#3a3533', roughness: 1 } },
  { id: 'aluBlack', name: 'Black anodised aluminium', group: 'Metal', set: 'brushed', tile: 0.6, p: { color: '#1b1c1e', metalness: 1, roughness: 1.1 } },
  { id: 'steel', name: 'Brushed stainless steel', group: 'Metal', set: 'brushed', tile: 0.6, p: { color: '#c9cacc', metalness: 1, roughness: 0.9 } },
  { id: 'brass', name: 'Brushed brass', group: 'Metal', set: 'brushed', tile: 0.6, p: { color: '#c79a52', metalness: 1, roughness: 0.85 } },
  { id: 'steelStained', name: 'Water-stained steel', group: 'Metal', set: 'leaking012', tile: 2.0, p: { metalness: 1, roughness: 1 } },
  { id: 'steelRusty', name: 'Rusty galvanised steel', group: 'Metal', set: 'metal041b', tile: 2.0, p: { metalness: 1, roughness: 1 } },
  { id: 'chrome', name: 'Polished chrome', group: 'Metal', set: null, p: { color: '#e8e9ea', metalness: 1, roughness: 0.04 } },
  { id: 'zinc', name: 'Zinc standing seam', group: 'Metal', set: 'zinc', tile: 3.0, p: { color: '#b9bec3', metalness: 1, roughness: 1 } },
  { id: 'glass', name: 'Clear glazing', group: 'Glass', set: null, p: { color: '#ffffff', roughness: 0.02, metalness: 0 }, x: { transmission: 1, ior: 1.52, thickness: 0.012, attenuationColor: '#cfe8df', attenuationDistance: 0.6, specularIntensity: 1 }, glass: true },
  { id: 'glassBronze', name: 'Bronze tinted glazing', group: 'Glass', set: null, p: { color: '#d8c3a6', roughness: 0.02 }, x: { transmission: 1, ior: 1.52, thickness: 0.012, attenuationColor: '#8a6a45', attenuationDistance: 0.05 }, glass: true },
  { id: 'glassFrosted', name: 'Frosted glass', group: 'Glass', set: null, p: { color: '#ffffff', roughness: 0.45 }, x: { transmission: 1, ior: 1.5, thickness: 0.01 }, glass: true },
  { id: 'glassReflective', name: 'Reflective coated glazing', group: 'Glass', set: null, p: { color: '#dfe9ee', roughness: 0.02 }, x: { transmission: 1, ior: 1.9, thickness: 0.012, attenuationColor: '#9fb6c4', attenuationDistance: 0.04, iridescence: 0.25, iridescenceIOR: 1.6 }, glass: true },
  { id: 'water', name: 'Pool water', group: 'Water', set: 'water', tile: 3.0, normalOnly: true, p: { color: '#3fb8c4', roughness: 0.04 }, x: { ior: 1.333 }, water: { water: 1, wSize: 2.2, wSpeed: 1, wHeight: 0.35, wMurk: 0.5 }, glass: true },
  { id: 'waterStill', name: 'Reflecting pool', group: 'Water', set: 'water', tile: 3.0, normalOnly: true, p: { color: '#1d3238', roughness: 0.02 }, x: { ior: 1.333 }, water: { water: 1, wSize: 3.5, wSpeed: 0.4, wHeight: 0.06, wMurk: 2.6 }, glass: true },
  { id: 'waterPond', name: 'Pond or lake', group: 'Water', set: 'water', tile: 3.0, normalOnly: true, p: { color: '#3b5a47', roughness: 0.05 }, x: { ior: 1.333 }, water: { water: 1, wSize: 4, wSpeed: 0.6, wHeight: 0.3, wMurk: 2.2 }, glass: true },
  { id: 'waterSea', name: 'Open sea', group: 'Water', set: 'water', tile: 3.0, normalOnly: true, p: { color: '#0f4f6e', roughness: 0.06 }, x: { ior: 1.333 }, water: { water: 1, wSize: 9, wSpeed: 1.3, wHeight: 0.9, wMurk: 3.5 }, glass: true },
  { id: 'linen', name: 'Linen upholstery', group: 'Textile', set: 'linen', tile: 0.4, p: { roughness: 1 }, x: { sheen: 0.6, sheenRoughness: 0.7, sheenColor: '#ffffff' } },
  { id: 'wool', name: 'Charcoal wool', group: 'Textile', set: 'wool', tile: 0.5, p: { color: '#3d3f42', roughness: 1 }, x: { sheen: 0.8, sheenRoughness: 0.8, sheenColor: '#9a9a9a' } },
  { id: 'velvet', name: 'Velvet', group: 'Textile', set: 'wool', tile: 0.35, p: { color: '#4a1726', roughness: 1 }, x: { sheen: 1, sheenRoughness: 0.42, sheenColor: '#e7a0b3' } },
  { id: 'sheer', name: 'Sheer curtain', group: 'Textile', set: 'linen', tile: 0.3, p: { color: '#f3efe6', roughness: 1, side: THREE.DoubleSide }, x: { sheen: 0.5, sheenRoughness: 0.6, sheenColor: '#ffffff' }, sss: { sss: 0.4, soft: 0.8, trans: 1.4, sssColor: '#fff1dc', thick: 0.01 } },
  { id: 'leather', name: 'Tan leather', group: 'Textile', set: 'leather', tile: 0.5, p: { color: '#9b5f36', roughness: 1 }, x: { clearcoat: 0.15, clearcoatRoughness: 0.4, sheen: 0.25, sheenRoughness: 0.5, sheenColor: '#d8b49a' } },
  { id: 'grass', name: 'Lawn', group: 'Landscape', set: 'grass', tile: 3.0, p: { roughness: 1 } },
  { id: 'gravelGround', name: 'Stony ground', group: 'Landscape', set: 'ground054', tile: 2.4, p: { roughness: 1 } },
  { id: 'foliage', name: 'Foliage', group: 'Landscape', set: 'foliage', tile: 1.2, p: { roughness: 1 }, sss: { sss: 0.25, soft: 0.6, trans: 1.0, sssColor: '#d9f07a', thick: 0.01 } },
  { id: 'bark', name: 'Bark', group: 'Landscape', set: 'bark', tile: 1.0, p: { roughness: 1 } },
];
export const presetById = Object.fromEntries(PRESETS.map((p) => [p.id, p]));

// ---------- Texture placement ----------
// Every texture slot that follows the material's UV placement (lightMap and envMap are excluded on purpose).
export const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap',
  'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap',
  'specularIntensityMap', 'specularColorMap', 'transmissionMap', 'thicknessMap',
  'displacementMap', 'anisotropyMap', 'iridescenceMap', 'iridescenceThicknessMap'];
export const UV_DEF = { tile: null, s: 1, a: 0, r: 0, ou: 0, ov: 0, seam: '', seamW: 0.12, mirror: false, flat: false };
const IDENT = { rx: 1, ry: 1, ox: 0, oy: 0, r: 0 };

// ---------- Edge stitching ----------
// A picture whose left edge does not match its right one shows a grid of joins when it is tiled. Rolling
// the picture by half moves that join to the middle and brings the two outer edges, which were neighbours
// in the original, together at the tile boundary. Fading the picture back in over the middle, where it is
// smooth, then leaves the result smooth everywhere, so the tile joins invisibly. The same pass runs again
// for the other direction when both pairs of edges are being stitched.
const STITCH_MAX = 8, STITCH_PIXELS = 16e6; // stitched pictures kept in hand; the least recently used go first
const stitchOf = new Map(); // picture + settings -> stitched picture
const sourceOf = new WeakMap(); // stitched picture -> the picture it was made from
const DRAWS = new Set(['HTMLImageElement', 'HTMLCanvasElement', 'OffscreenCanvas', 'ImageBitmap', 'SVGImageElement', 'VideoFrame']);
// Compressed and cube textures cannot be copied through a canvas.
const drawable = (im) => !!im && !Array.isArray(im) && im.width > 0 && im.height > 0
  && DRAWS.has(im.constructor && im.constructor.name) && im.complete !== false;
export const rawSource = (t) => (t && sourceOf.get(t.source)) || t?.source;

// A coarse map of the picture's own light and shade, inverted. Shrinking the picture right down and
// blurring what is left keeps only the broad bright and dark areas, and no fine detail.
function shadeField(src, W, H) {
  const n = 64, sw = Math.max(8, Math.round(W >= H ? n : (n * W) / H)), sh = Math.max(8, Math.round(H >= W ? n : (n * H) / W));
  const a = document.createElement('canvas'); a.width = sw; a.height = sh;
  const x = a.getContext('2d');
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, sw, sh);
  const c = document.createElement('canvas'); c.width = sw; c.height = sh;
  const y = c.getContext('2d');
  y.filter = 'blur(4px)'; y.drawImage(a, 0, 0); y.filter = 'none';
  y.globalCompositeOperation = 'difference'; y.fillStyle = '#fff'; y.fillRect(0, 0, sw, sh);
  a.width = a.height = 1;
  return c;
}
// Lighten the picture's dark side and darken its bright side, leaving the detail alone. A photograph
// lit from one side tiles as a chequerboard of bright and dark patches however well its edges match,
// and evening the shading out is what removes that.
function flatten(src, W, H) {
  const f = shadeField(src, W, H);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const o = out.getContext('2d');
  o.drawImage(src, 0, 0, W, H);
  o.globalCompositeOperation = 'soft-light';
  o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high';
  o.drawImage(f, 0, 0, W, H);
  o.drawImage(f, 0, 0, W, H); // twice: one pass of soft light is gentle by design
  f.width = f.height = 1;
  return out;
}

// How much of the picture itself to show: none at the two edges, all across the middle, eased in between.
function fadeIn(ctx, W, H, bw, acrossX) {
  const g = acrossX ? ctx.createLinearGradient(0, 0, W, 0) : ctx.createLinearGradient(0, 0, 0, H);
  const n = 10, ease = (t) => (0.5 - 0.5 * Math.cos(Math.PI * t)).toFixed(4);
  for (let i = 0; i <= n; i++) g.addColorStop((i / n) * bw, `rgba(0,0,0,${ease(i / n)})`);
  for (let i = 0; i <= n; i++) g.addColorStop(1 - bw + (i / n) * bw, `rgba(0,0,0,${ease(1 - i / n)})`);
  return g;
}
function stitchAxis(src, W, H, bw, acrossX) {
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const o = out.getContext('2d');
  const h = acrossX ? Math.round(W / 2) : Math.round(H / 2);
  if (acrossX) { o.drawImage(src, h, 0, W - h, H, 0, 0, W - h, H); o.drawImage(src, 0, 0, h, H, W - h, 0, h, H); }
  else { o.drawImage(src, 0, h, W, H - h, 0, 0, W, H - h); o.drawImage(src, 0, 0, W, h, 0, H - h, W, h); }
  const top = document.createElement('canvas'); top.width = W; top.height = H;
  const x = top.getContext('2d');
  x.drawImage(src, 0, 0, W, H);
  x.globalCompositeOperation = 'destination-in';
  x.fillStyle = fadeIn(x, W, H, bw, acrossX);
  x.fillRect(0, 0, W, H);
  o.drawImage(top, 0, 0);
  top.width = top.height = 1; // let the working copy go
  return out;
}
// The stitched picture for these settings, or null when it cannot be made (pictures from another site
// cannot be copied, and very large ones are not worth the memory); the caller then mirrors instead.
function stitched(src, ax, ay, bw, flat) {
  const im = src && src.data;
  if (!drawable(im) || !(ax || ay || flat)) return null;
  const W = im.width, H = im.height;
  if (W * H > 17e6) return null;
  const key = `${src.uuid}|${ax ? 1 : 0}${ay ? 1 : 0}${flat ? 1 : 0}|${bw.toFixed(3)}`;
  const had = stitchOf.get(key);
  if (had) { stitchOf.delete(key); stitchOf.set(key, had); return had; } // keep the freshly used ones
  let out;
  try {
    let c = im;
    if (flat) c = flatten(c, W, H); // even the shading out first: it changes the edges the stitch joins
    if (ax) c = stitchAxis(c, W, H, bw, true);
    if (ay) c = stitchAxis(c, W, H, bw, false);
    out = new THREE.Source(c);
  } catch (e) { return null; }
  stitchOf.set(key, out); sourceOf.set(out, src);
  // Each stitched picture is a copy in memory and another texture on the graphics card, so keep only a
  // few of the most recently used: a phone has no room for a dozen of them.
  let held = 0;
  for (const v of stitchOf.values()) held += (v.data.width || 0) * (v.data.height || 0);
  while (stitchOf.size > 1 && (stitchOf.size > STITCH_MAX || held > STITCH_PIXELS)) {
    const k0 = stitchOf.keys().next().value, v0 = stitchOf.get(k0);
    held -= (v0.data.width || 0) * (v0.data.height || 0);
    stitchOf.delete(k0);
  }
  return out;
}
// Give one texture the stitched picture (or the plain one) and the wrapping that goes with it.
function seamTexture(t, S, ident, colour) {
  const raw = rawSource(t);
  const flat = S.flat && colour; // only the colour picture carries light and shade
  const fade = S.seam && !S.mirror;
  let src = raw, mx = false, my = false;
  if (S.seam && S.mirror) { mx = S.ax; my = S.ay; }
  if (fade || flat) {
    const s = stitched(raw, fade && S.ax, fade && S.ay, S.bw, flat);
    if (s) src = s; else if (S.seam) { mx = S.ax; my = S.ay; } // a picture that cannot be copied: mirror instead
  }
  // Letting go of the old picture first: the graphics card has already been given storage of a fixed size for it,
  // and handing the same texture a new picture without that would be refused.
  if (t.source !== src) { t.dispose(); t.source = src; t.needsUpdate = true; }
  if (ident) return; // nothing placed and nothing stitched: leave the model's own wrapping alone
  const wu = mx ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
  const wv = my ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
  if (t.wrapS !== wu || t.wrapT !== wv) { t.wrapS = wu; t.wrapT = wv; t.needsUpdate = true; }
}

// Give the material its own texture objects (sharing the same image on the GPU) so placement changes never
// leak into other materials that use the same texture. Remembers each texture's original transform.
export function ownTextures(m) {
  const seen = new Map();
  for (const k of TEX_KEYS) {
    const t = m[k];
    if (!t || t.userData.owner === m.uuid) continue;
    let c = seen.get(t);
    if (!c) {
      c = t.clone();
      c.userData.owner = m.uuid;
      c.userData.base = t.userData.owner ? t.userData.base : { rx: t.repeat.x, ry: t.repeat.y, ox: t.offset.x, oy: t.offset.y, r: t.rotation };
      seen.set(t, c);
    }
    m[k] = c;
  }
}
function adopt(m, tex) {
  const c = tex.clone(); c.userData = { owner: m.uuid, base: { ...IDENT } };
  // A picture still on its way: nothing to send to the graphics card yet; refreshed when it arrives.
  if (waiting.has(tex.source)) { c.version = 0; waiting.get(tex.source).push(c); }
  return c;
}

export const uvOf = (m) => ({ ...UV_DEF, ...(m.userData.uv || {}) });
export const isMetric = (m) => uvOf(m).tile > 0 && (m.userData.uvm || 0) > 0;
// Apply the material's placement (size or repeat, stretch, rotation, offset) to all of its textures.
export function applyUV(m) {
  const U = uvOf(m); m.userData.uv = U;
  const uvm = m.userData.uvm || 0;
  const metric = U.tile > 0 && uvm > 0;
  const K = metric ? uvm / U.tile : U.s;
  const ku = K * Math.pow(2, -U.a / 2), kv = K * Math.pow(2, U.a / 2);
  const seam = typeof U.seam === 'string' ? U.seam : '';
  const S = { seam, ax: seam.includes('x'), ay: seam.includes('y'), mirror: !!U.mirror, flat: !!U.flat, bw: Math.min(0.5, Math.max(0.02, +U.seamW || 0.12)) };
  const ident = !seam && !S.flat && !metric && U.s === 1 && U.a === 0 && U.r === 0 && U.ou === 0 && U.ov === 0;
  if (!ident) ownTextures(m);
  for (const k of TEX_KEYS) {
    const t = m[k];
    if (!t || t.userData.owner !== m.uuid) continue;
    const b = t.userData.base || IDENT;
    // Real-size mode sets the repeat outright; repeat mode scales the texture's own repeat.
    if (metric) t.repeat.set(ku, kv); else t.repeat.set(b.rx * ku, b.ry * kv);
    t.offset.set(b.ox + U.ou, b.oy + U.ov);
    t.rotation = b.r + U.r * DEG;
    t.center.set(0.5, 0.5);
    seamTexture(t, S, ident, k === 'map');
  }
  // A shine map can be larger or smaller than the rest (puddles bigger than the tiles they lie on).
  const sm = m.specularIntensityMap;
  if (sm?.userData?.shine && sm.userData.owner === m.uuid) {
    const z = exOf(m).shineSize || 1;
    sm.repeat.divideScalar(z);
    if (sm.wrapS !== THREE.RepeatWrapping || sm.wrapT !== THREE.RepeatWrapping) { sm.wrapS = sm.wrapT = THREE.RepeatWrapping; sm.needsUpdate = true; }
  }
}
// Compatibility helper for the ground disc: texture size in metres on metre UVs.
export function setTile(m, tile) { m.userData.uvm = m.userData.uvm || 1; m.userData.uv = { ...uvOf(m), tile }; m.userData.tile = tile; applyUV(m); }

// Average real-world size of one UV unit over the meshes (metres per UV unit), from triangle areas.
// Returns 0 when the UVs are missing or degenerate over most of the surface.
export function uvMetres(meshes) {
  let wa = 0, ua = 0, total = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  let all = 0;
  for (const o of meshes) { const g = o.geometry; if (g?.attributes.position) all += (g.index ? g.index.count : g.attributes.position.count) / 3; }
  const step = Math.max(1, Math.floor(all / 30000)); // sample about 30k triangles in total
  for (const o of meshes) {
    const g = o.geometry, pos = g?.attributes.position, uv = g?.attributes.uv;
    if (!pos) continue;
    o.updateWorldMatrix(true, false);
    const mw = o.matrixWorld, idx = g.index;
    const tris = (idx ? idx.count : pos.count) / 3;
    for (let t = step >> 1; t < tris; t += step) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mw); b.fromBufferAttribute(pos, i1).applyMatrix4(mw); c.fromBufferAttribute(pos, i2).applyMatrix4(mw);
      const area = e1.subVectors(b, a).cross(e2.subVectors(c, a)).length() * 0.5;
      if (!(area > 1e-10)) continue;
      total += area;
      if (!uv) continue;
      const u0 = uv.getX(i0), v0 = uv.getY(i0), u1 = uv.getX(i1), v1 = uv.getY(i1), u2 = uv.getX(i2), v2 = uv.getY(i2);
      const uva = Math.abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) * 0.5;
      if (uva > 1e-12 && isFinite(uva)) { wa += area; ua += uva; }
    }
  }
  if (!total || wa < total * 0.3 || ua <= 0) return 0;
  return Math.sqrt(wa / ua);
}

// ---------- Library ----------
// reflect: environment reflection strength. ssr: how much of the surroundings this surface mirrors back in the
// picture, on top of the sky or HDRI it already reflects. Shine map: gloss (how much smoother its white parts are), matte (how
// much reflection its black parts lose), shineStr (how strongly it shows at all), shineWet (its white parts as
// standing water), shineSize (its size against the colour map), shineInv (read the other way round).
// Wet surface: damp (the whole surface wet through: darker, glossier), pud (how full the puddles are, 0 none),
// pudSize (metres), pudEdge (the damp band round each puddle), pudSeed (which pattern), mirror (puddles mirror
// what stands around them, not only the sky). sss..thick: subsurface scattering. hue..rc: colour-map and roughness-map
// adjustments. vary: breaks up visible texture repeats. water..wMurk: water surface (ripples, depth).
const EX_DEF = { reflect: 1, ssr: 1, gloss: 0.6, matte: 0.7, shineStr: 1, shineWet: 0, shineSize: 1, shineInv: false,
  damp: 0, pud: 0, pudSize: 2.5, pudEdge: 0.5, pudRefl: 1, pudSeed: 0, mirror: true, sss: 0, sssColor: '#ffc29a', soft: 0.5, trans: 0, thick: 0.02,
  hue: 0, sat: 1, bright: 1, contrast: 1, vary: 0, rc: 1,
  water: 0, wSize: 3, wSpeed: 1, wHeight: 0.4, wMurk: 0.8 };
export { EX_DEF };

export function makeMaterial(id, overrides = {}) {
  const P = presetById[id];
  const m = new THREE.MeshPhysicalMaterial({ name: P.name, color: '#ffffff', roughness: 1, metalness: 0 });
  applyPreset(m, id);
  m.userData.uvm = 1; applyUV(m);
  for (const k in overrides) {
    if (m[k] && m[k].isColor) m[k].set(overrides[k]); else m[k] = overrides[k];
  }
  return m;
}

// Apply a preset onto an existing physical material (keeps identity so meshes stay linked).
// Placement is reset to the preset's real-world size; call applyUV afterwards with userData.uvm set.
export function applyPreset(m, id) {
  const P = presetById[id];
  for (const k of TEX_KEYS) m[k] = null;
  m.color.set('#ffffff'); m.emissive.set('#000000'); m.emissiveIntensity = 1;
  m.metalness = 0; m.roughness = 1; m.opacity = 1; m.transparent = false; m.alphaTest = 0;
  m.transmission = 0; m.thickness = 0; m.ior = 1.5; m.clearcoat = 0; m.clearcoatRoughness = 0;
  m.sheen = 0; m.sheenRoughness = 1; m.sheenColor.set('#000000');
  m.attenuationDistance = Infinity; m.attenuationColor.set('#ffffff'); m.specularIntensity = 1; m.specularColor.set('#ffffff');
  m.iridescence = 0; m.iridescenceIOR = 1.3; m.anisotropy = 0; m.anisotropyRotation = 0; m.dispersion = 0; m.bumpScale = 1; delete m.userData.waterOn;
  m.normalScale.set(1, 1); m.aoMapIntensity = 1; m.envMapIntensity = 1;
  m.blending = THREE.NormalBlending; m.depthWrite = true; delete m.userData.fastGlass;
  delete m.userData.interiorLight; delete m.userData.baseEmissive;
  if (P.set) {
    const s = getSet(P.set);
    if (!P.normalOnly) {
      m.map = adopt(m, s.map);
      // One ORM texture; skip the metalness lookup for non-metals (saves a texture fetch per pixel).
      const orm = adopt(m, s.ormMap);
      m.roughnessMap = orm; m.metalnessMap = (P.p.metalness || 0) > 0 ? orm : null; m.aoMap = orm; m.aoMapIntensity = 0.6;
    }
    m.normalMap = adopt(m, s.normalMap);
  }
  for (const k in P.p) { if (m[k] && m[k].isColor) m[k].set(P.p[k]); else m[k] = P.p[k]; }
  for (const k in (P.x || {})) { if (m[k] && m[k].isColor) m[k].set(P.x[k]); else m[k] = P.x[k]; }
  m.userData.ex = { ...EX_DEF, ...(P.sss || {}), ...(P.water || {}) };
  m.userData.uv = { ...UV_DEF, tile: P.set ? P.tile : null };
  m.userData.preset = id; m.userData.tile = P.tile || null;
  m.userData.glass = !!P.glass;
  m.name = m.userData.customName || P.name;
  if (EX.has(m) || P.water || P.glass) patchEx(m);
  m.needsUpdate = true;
  return m;
}

// Upgrade any material to MeshPhysicalMaterial, preserving standard properties.
export function toPhysical(src) {
  if (src.isMeshPhysicalMaterial) return src;
  const m = new THREE.MeshPhysicalMaterial();
  if (src.isMeshStandardMaterial) {
    THREE.MeshStandardMaterial.prototype.copy.call(m, src);
    m.type = 'MeshPhysicalMaterial';
    m.defines = { STANDARD: '', PHYSICAL: '' };
  } else {
    copyLegacy(m, src);
  }
  m.name = src.name; m.userData = JSON.parse(JSON.stringify(src.userData || {}));
  return m;
}

// Convert Phong / Lambert / Basic materials from OBJ, FBX, DAE into PBR.
export function toStandard(src) {
  if (src.isMeshStandardMaterial) return src;
  const m = new THREE.MeshStandardMaterial();
  copyLegacy(m, src);
  m.name = src.name; m.userData = { ...src.userData };
  return m;
}

function copyLegacy(m, src) {
  if (src.color) m.color.copy(src.color);
  m.map = src.map || null;
  m.normalMap = src.normalMap || null;
  if (src.normalScale) m.normalScale.copy(src.normalScale);
  if (src.bumpMap) { m.bumpMap = src.bumpMap; m.bumpScale = src.bumpScale; }
  m.alphaMap = src.alphaMap || null;
  m.aoMap = src.aoMap || null;
  m.lightMap = src.lightMap || null; m.lightMapIntensity = src.lightMapIntensity ?? 1;
  if (src.emissive) { m.emissive.copy(src.emissive); m.emissiveMap = src.emissiveMap || null; m.emissiveIntensity = src.emissiveIntensity ?? 1; }
  m.opacity = src.opacity; m.transparent = src.transparent; m.alphaTest = src.alphaTest;
  m.side = src.side; m.vertexColors = src.vertexColors;
  const shin = src.shininess ?? 20;
  m.roughness = src.isMeshBasicMaterial ? 1 : Math.min(1, Math.max(0.05, Math.sqrt(2 / (shin + 2))));
  m.metalness = 0;
  if (src.specular && src.specular.getHSL) { const hsl = {}; src.specular.getHSL(hsl); if (hsl.l > 0.7 && shin > 80) m.roughness *= 0.6; }
  if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
  if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
}

// ---------- Shader extensions ----------
// Reflection strength: three.js replaces material.envMapIntensity with scene.environmentIntensity whenever the
// scene environment is used, so a per-material control has to scale the reflected radiance in the shader.
// Subsurface scattering: wrapped diffuse (light bleeding past the shading terminator, tinted by the scatter
// colour), diffuse + forward-scattered translucency for thin parts lit from behind, and sky light from behind.
// The sun's self-shadow is bypassed for the SSS terms by testing the shadow map again with the depth pushed
// toward the light by the material's thickness, so thin objects pass light while walls in front still block it.
// Brushed metal (anisotropy) takes its brushing direction from the texture coordinates. Exports often give plain
// materials no coordinates, or all at (0, 0); three.js then gets a zero direction and normalises it, so whole
// surfaces fill with black specks. Where the direction is missing, brush along the world's horizontal instead.
{
  const C = THREE.ShaderChunk, from = 'material.anisotropyB = tbn[ 1 ] * anisotropyV.x - tbn[ 0 ] * anisotropyV.y;';
  // Window daylight is a rectangular light the size of the opening. Its reflection on a benchtop was the
  // same width as the light itself, so on anything but a mirror it dissolved into the diffuse glow. The
  // lookup is tightened with roughness, and a polished surface is given more of that reflection back.
  const winFrom = 'vec2 uv = LTC_Uv( normal, viewDir, roughness );';
  const winSpec = 'reflectedLight.directSpecular += lightColor * fresnel * LTC_Evaluate( normal, viewDir, position, mInv, rectCoords );';
  if (C.lights_physical_pars_fragment.includes(winFrom) && !C.lights_physical_pars_fragment.includes('exWinR')) {
    C.lights_physical_pars_fragment = C.lights_physical_pars_fragment
      .replace(winFrom, 'float exWinR = max( 0.045, roughness * roughness );\n\t\tvec2 uv = LTC_Uv( normal, viewDir, exWinR );')
      .replace(winSpec, 'reflectedLight.directSpecular += lightColor * fresnel * LTC_Evaluate( normal, viewDir, position, mInv, rectCoords ) * ( 1.0 + 4.0 * pow( 1.0 - roughness, 2.0 ) );');
  }
  if (C.lights_physical_fragment.includes(from) && !C.lights_physical_fragment.includes('exAnisoSafe')) {
    C.lights_physical_fragment = C.lights_physical_fragment.replace(from, `${from}
	// exAnisoSafe
	if ( dot( material.anisotropyT, material.anisotropyT ) < 1e-8 || dot( material.anisotropyB, material.anisotropyB ) < 1e-8 ) {
		vec3 exUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
		vec3 exT = cross( exUp, normal );
		if ( dot( exT, exT ) < 1e-6 ) exT = cross( normalize( ( viewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz ), normal );
		exT = normalize( exT );
		vec3 exB = cross( normal, exT );
		material.anisotropyT = exT * anisotropyV.x + exB * anisotropyV.y;
		material.anisotropyB = exB * anisotropyV.x - exT * anisotropyV.y;
	} else {
		material.anisotropyT = normalize( material.anisotropyT );
		material.anisotropyB = normalize( material.anisotropyB );
	}`);
  } else if (!C.lights_physical_fragment.includes('exAnisoSafe')) console.warn('Anisotropy guard: shader chunk changed');
}


const BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); BLACK.needsUpdate = true;
// mirror…: the planar reflection the viewer draws for puddles (its picture, the matrix that finds a world point in
// it, the height of its plane, and whether there is one this frame). mirrorSeen: the meshes with mirroring
// puddles drawn last frame. rain: 1 while it rains (rings on the puddles).
export const SHARED = { envLight: { value: 1 }, inside: { value: 0 }, day: { value: new THREE.Vector4(1, 1, 1, 0) }, snow: { value: new THREE.Vector4(0, 0, 0, 0) }, snowRoof: { value: null }, snowRect: { value: new THREE.Vector4(0, 0, 1, 1) }, snowOn: false, shadowRange: { value: 100 }, time: { value: 0 }, waterSeen: false,
  mirror: { value: BLACK }, mirrorMat: { value: new THREE.Matrix4() }, mirrorInfo: { value: new THREE.Vector4(0, 0, 0, 0) },
  mirrorBlank: BLACK, mirrorSeen: new Set(), inMirror: false, rain: { value: 0 } };

// The puddle pattern is a smooth random height field; a puddle lies where it dips below the water level. This is
// the same field worked out here, to turn "how much of the surface is under water" into that level.
let pudLevels = null;
function pudLevel(cover) {
  if (!pudLevels) {
    const fr = (x) => x - Math.floor(x);
    const hash = (x, y) => { let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031); const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fr((a + b) * c); };
    const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };
    const N = 16000, a = new Float32Array(N);
    for (let k = 0; k < N; k++) { const x = (k % 127) * 0.731 + 3.1, y = Math.floor(k / 127) * 0.677 + 1.7; a[k] = 0.6 * vn(x, y) + 0.28 * vn(x * 2.13 + 7.1, y * 2.13 + 3.7) + 0.12 * vn(x * 4.7 + 1.3, y * 4.7 + 9.2); }
    pudLevels = a.sort();
  }
  return pudLevels[Math.min(pudLevels.length - 1, Math.max(0, Math.round(cover * (pudLevels.length - 1))))];
}
const EX = new WeakMap();
export const exOf = (m) => ({ ...EX_DEF, ...(m.userData.ex || {}) });
const sssActive = (p) => p.sss > 0.001 || p.trans > 0.001;

const LAMBERT = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
const SSS_DIRECT = `
	#ifdef EX_SSS
	{
		float exNL = dot( geometryNormal, directLight.direction );
		float exW = exSSSParams.y;
		vec3 exAlb = material.diffuseColor * exSSSColor;
		float exWrap = saturate( ( exNL + exW ) / ( 1.0 + exW ) );
		reflectedLight.directDiffuse += exSSSLight * max( exWrap - saturate( exNL ), 0.0 ) * BRDF_Lambert( exAlb ) * exSSSParams.x;
		vec3 exH = normalize( directLight.direction + geometryNormal * 0.3 );
		float exFwd = pow( saturate( dot( geometryViewDir, - exH ) ), 6.0 );
		reflectedLight.directDiffuse += exSSSLight * exAlb * exSSSParams.z * ( saturate( - exNL ) * RECIPROCAL_PI + exFwd * 0.35 );
	}
	#endif`;
function sssLightsChunk() {
  let c = THREE.ShaderChunk.lights_fragment_begin;
  c = c.replace('getPointLightInfo( pointLight, geometryPosition, directLight );', '$&\n\t\texSSSLight = directLight.color;')
    .replace('getSpotLightInfo( spotLight, geometryPosition, directLight );', '$&\n\t\texSSSLight = directLight.color;')
    .replace('getDirectionalLightInfo( directionalLight, directLight );', '$&\n\t\texSSSLight = directLight.color;')
    .replace(/(directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \][^;]*;)/,
      '$1\n\t\texSSSLight *= receiveShadow ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias - ( exSSSParams.w + directionalLightShadow.shadowNormalBias ) / exShadowRange, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;');
  return c;
}
let chunkCache = null;
// Exact reflectance of a smooth dielectric for unpolarised light (c = cosine of the viewing angle, n = index of
// refraction). Rises much more steeply towards grazing angles than the usual approximation.
const FRESNEL = `
float exFresnel( float c, float n ) {
	float g = sqrt( max( n * n - 1.0 + c * c, 0.0 ) );
	float a = ( g - c ) / ( g + c );
	float b = ( c * ( g + c ) - 1.0 ) / ( c * ( g - c ) + 1.0 );
	return clamp( 0.5 * a * a * ( 1.0 + b * b ), 0.0, 1.0 );
}`;
// Wet surfaces. Uniforms: exShine (gloss of the shine map's white parts, its strength, white parts as water, matte
// of its black parts); exPud (water level in the height field, puddle size in metres, damp band, overall damp);
// exPud2 (puddles on, pattern offset, reflectiveness of the water, negative when the mirror is off).
const WET_PARS = `uniform vec4 exShine;
uniform vec4 exPud;
uniform vec4 exPud2;
uniform sampler2D exMirror;
uniform mat4 exMirrorMat;
uniform vec4 exMirrorInfo;
uniform float exRain;
uniform float exTime;
float exHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
float exVN( vec2 p ) {
	vec2 i = floor( p ), f = fract( p ), u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( exHash( i ), exHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( exHash( i + vec2( 0.0, 1.0 ) ), exHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
// Rings spreading from raindrops: one drop per cell, each at its own moment; returns the slope of the surface.
vec2 exRings( vec2 p, float t, float k ) {
	vec2 id = floor( p ), f = fract( p ) - 0.5;
	float h = exHash( id + k );
	float ph = fract( t + h );
	vec2 d = f - ( vec2( exHash( id + 3.1 + k ), exHash( id + 7.7 + k ) ) - 0.5 ) * 0.4;
	float r = length( d ), front = ph * 0.34;
	float ring = sin( 48.0 * ( r - front ) ) * ( 1.0 - smoothstep( 0.0, 0.09, abs( r - front ) ) ) * ( 1.0 - ph ) * ( 1.0 - ph );
	return d / max( r, 1e-4 ) * ring;
}`;
// Lying snow. exSnow: amount (0-1), 1 for leaves and other cut-outs. exSnowRoof/exSnowRect: height of the highest
// surface over each spot of the site (effects.js), so that nothing under a roof is covered.
const SNOW_PARS = `uniform vec4 exSnow;
uniform sampler2D exSnowRoof;
uniform vec4 exSnowRect;
uniform float exSnowSheen;
uniform sampler2D exSnowRoad;
uniform float exSnowRoadAmt;
uniform sampler2D exPrint;
uniform vec4 exPrintRect;
float exSnH( vec2 p ) { p = fract( p * vec2( 123.34, 345.45 ) ); p += dot( p, p + 34.345 ); return fract( p.x * p.y ); }
float exSnN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( exSnH( i ), exSnH( i + vec2( 1.0, 0.0 ) ), f.x ), mix( exSnH( i + vec2( 0.0, 1.0 ) ), exSnH( i + vec2( 1.0, 1.0 ) ), f.x ), f.y ); }`;
const SNOW_LOCAL = `
varying vec3 vExObj;
uniform sampler2D exCarTop;
uniform vec4 exCarRect;
float exSnH3( vec3 p ) { p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) ); p += dot( p, p.yxz + 33.33 ); return fract( ( p.x + p.y ) * p.z ); }
float exSnN3( vec3 p ) { vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); vec2 e = vec2( 0.0, 1.0 );
	return mix( mix( mix( exSnH3( i ), exSnH3( i + e.yxx ), f.x ), mix( exSnH3( i + e.xyx ), exSnH3( i + e.yyx ), f.x ), f.y ),
		mix( mix( exSnH3( i + e.xxy ), exSnH3( i + e.yxy ), f.x ), mix( exSnH3( i + e.xyy ), exSnH3( i + e.yyy ), f.x ), f.y ), f.z ); }`;
function exFragment(fs, F) {
  if (F.sss && !chunkCache) {
    const pars = THREE.ShaderChunk.lights_physical_pars_fragment;
    if (!pars.includes(LAMBERT)) console.warn('SSS: lighting chunk changed; translucency disabled');
    chunkCache = { pars: pars.replace(LAMBERT, LAMBERT + SSS_DIRECT), begin: sssLightsChunk() };
  }
  let s = fs.replace('#include <common>', `#include <common>
uniform float exReflect;
uniform float exEnvLight;
uniform float exInside;
uniform vec4 exDay;
varying float vSky;
${F.wet ? WET_PARS : ''}
${F.snow ? SNOW_PARS + (F.snowLocal ? SNOW_LOCAL : '') : ''}
${F.sss ? '#define EX_SSS\nuniform vec3 exSSSColor;\nuniform vec4 exSSSParams;\nuniform float exShadowRange;\nvec3 exSSSLight = vec3( 0.0 );' : ''}
${F.tex ? 'uniform vec4 exTexA;\nuniform vec4 exTexB;' : ''}
${F.glass || F.water ? `uniform vec4 exGlass;\nfloat exAlpha = 1.0;\nfloat exBody = 1.0;${FRESNEL}` : ''}
${F.water ? 'uniform vec4 exWater;\nuniform float exTime;\nvarying vec3 exWPos;' : ''}`);
  /* Daylight measured into the mesh (daylight.js).

     How much of the sky this point can see through the building's openings, worked out once and carried in
     the vertices, times the sky's own colour and strength. It goes in exactly where three gathers a light
     map, because that is what it is: light that was computed elsewhere and belongs to the surface rather
     than to any lamp. Costs one multiply-add a pixel and nothing else - no pass, no light, no budget - which
     is the only reason a room four metres from its window can be lit at all on a phone.

     Always compiled in, never switched: a material patched and unpatched means every shader in the building
     rebuilt the moment somebody bakes, which is a freeze. With nothing baked the attribute reads zero and
     the dial sits at zero, and the line costs what it says. */
  s = s.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
	irradiance += exDay.rgb * ( vSky * exDay.a );`);

  // Lying snow (see SNOW_PARS). Put in first so that it lands after the wet block below and covers puddles too.
  if (F.snow) {
    s = s.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	float exSvK = 0.0; // how much snow lies here, for the glow below
	float exSatN = 0.5; // the satin sheen's soft patches
	{
		vec3 exSp = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
		exSp.xz += exSnow.zw; // which pattern
		vec3 exSn = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
		${F.snowLocal ? `// Things that move (placed objects, cars being driven): the pattern is laid out in the object's own space, so it
		// travels with it; the test for the open sky below still goes by where it is.
		vec3 exSq = vExObj + exSnow.zwz;
		float exN1 = exSnN3( exSq * 0.9 ), exN2 = 0.6 * exSnN3( exSq * 4.1 ) + 0.4 * exSnN3( exSq * 11.7 );`
    : `vec3 exSq = exSp;
		float exN1 = exSnN( mat2( 0.8, -0.6, 0.6, 0.8 ) * exSp.xz * 0.9 ), exN2 = 0.6 * exSnN( mat2( 0.6, 0.8, -0.8, 0.6 ) * exSp.xz * 4.1 + exSp.y * 2.1 ) + 0.4 * exSnN( mat2( 0.96, 0.28, -0.28, 0.96 ) * exSp.xz * 11.7 - exSp.y * 3.3 );`}
		float exNs = 0.65 * exN1 + 0.35 * exN2;
		// How much the surface faces the sky; leaves and other cut-outs (exSnow.y) catch it whichever way they face.
		float exUp = mix( exSn.y, 0.55 + 0.45 * abs( exSn.y ), exSnow.y );
		float exThr = mix( 1.2, 0.42, exSnow.x );
		float exSv = smoothstep( exThr - 0.07, exThr + 0.07, exUp + ( exNs - 0.5 ) * mix( 0.5, 0.9, exSnow.y ) );
		// Only where open to the sky: the same roof height map that stops rain and snow falling indoors, read a
		// little to the side by the noise so that the line under an eave is not stepped.
		${F.snowLocal ? `// A car or other placed object: only on its own topmost surfaces (roof, bonnet, glass), not on the dashboard
		// or seats seen through a window. exCarTop: the object's highest surface over each spot, in its own frame.
		if ( exCarRect.z > 0.0 ) {
			vec2 exCu = ( vExObj.xz - exCarRect.xy ) / exCarRect.zw;
			if ( exCu.x > 0.0 && exCu.x < 1.0 && exCu.y > 0.0 && exCu.y < 1.0 ) exSv *= smoothstep( -0.06, -0.03, vExObj.y - texture2D( exCarTop, exCu ).r );
		}` : ''}
		if ( exSnowRect.z > 0.0 ) {
			vec2 exRu = ( exSp.xz + ( vec2( exN2, exN1 ) - 0.5 ) * 0.5 - exSnow.zw - exSnowRect.xy ) / exSnowRect.zw;
			if ( exRu.x > 0.0 && exRu.x < 1.0 && exRu.y > 0.0 && exRu.y < 1.0 ) exSv *= step( texture2D( exSnowRoof, exRu ).r - 0.35, exSp.y );
		}
		${F.road ? `// Roads: traffic and gritting keep them mostly clear. exSnowRoad is 1 deep inside a road and falls off towards
		// its edges (effects.js), so the snow that is left lies along the kerbs, in ragged patches, and less in the middle.
		{
			float exRd = 1.0;
			if ( exSnowRect.z > 0.0 ) exRd = texture2D( exSnowRoad, ( exSp.xz - exSnow.zw - exSnowRect.xy ) / exSnowRect.zw ).r;
			float exClr = smoothstep( 0.2, 0.8, exRd + ( exNs - 0.5 ) * 0.45 );
			exSv *= mix( 1.0, exSnowRoadAmt, clamp( 0.3 + 0.7 * exClr, 0.0, 1.0 ) );
		}` : ''}
		${F.snowLocal ? '' : `// Footprints (effects.js SnowPrints): a map of how deep the snow is pressed down around where people walked. Thin
		// snow is pushed aside to the ground; deeper snow keeps a dip, shaded by its slope, and is a little greyer packed.
		float exPd = 0.0; vec3 exPg = vec3( 0.0 );
		if ( exPrintRect.w > 0.5 && exSv > 0.01 ) {
			vec2 exPu = ( exSp.xz - exSnow.zw - exPrintRect.xy ) / exPrintRect.z;
			if ( exPu.x > 0.0 && exPu.x < 1.0 && exPu.y > 0.0 && exPu.y < 1.0 ) {
				exPd = texture2D( exPrint, exPu ).r;
				if ( exPd > 0.004 ) {
					float exPe = 0.02 / exPrintRect.z, exDep = 0.02 + 0.05 * exSnow.x;
					exPg = vec3( texture2D( exPrint, exPu + vec2( exPe, 0.0 ) ).r - texture2D( exPrint, exPu - vec2( exPe, 0.0 ) ).r, 0.0, texture2D( exPrint, exPu + vec2( 0.0, exPe ) ).r - texture2D( exPrint, exPu - vec2( 0.0, exPe ) ).r ) * ( exDep / 0.03 );
					exPg *= 0.6 / max( 0.6, length( exPg ) ); // the walls of a print are steep, but the snow's own light softens them
					exSv *= 1.0 - exPd * clamp( 1.25 - 1.4 * exSnow.x, 0.0, 0.9 );
				}
			}
		}`}
		${F.wet ? 'exPudV *= 1.0 - exSv; exMatteV *= 1.0 - exSv;' : ''}
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.64, 0.67, 0.73 ) * ( 0.88 + 0.12 * exN2 ), exSv );
		// Sheen: a satin glow, not sparkle. The surface gets smoother (a broad, soft reflection of the sun and sky), by
		// different amounts in soft patches a hand's width to a stride across, and its facing wanders a little over
		// those patches, so the glow spreads and varies like real wind-packed snow.
		exSatN = 0.55 * exSnN( exSq.xz * 1.7 + 3.1 ) + 0.45 * exSnN( exSq.xz * 6.3 - 1.7 );
		roughnessFactor = mix( roughnessFactor, mix( 0.82, mix( 0.62, 0.3, exSatN ), exSnowSheen ), exSv );
		if ( exSnowSheen > 0.0 ) {
			vec3 exTw = vec3( exSnN( exSq.xz * 3.1 + 7.3 ) - 0.5, 0.0, exSnN( exSq.xz * 3.1 - 5.9 ) - 0.5 ) * 0.22 * exSnowSheen * exSv;
			normal = normalize( normal + ( viewMatrix * vec4( exTw, 0.0 ) ).xyz );
		}
		metalnessFactor *= 1.0 - exSv;
		normal = normalize( mix( normal, nonPerturbedNormal, exSv * 0.85 ) );
		exSvK = exSv;
		diffuseColor.a = mix( diffuseColor.a, 1.0, exSv ); // snow lying on glass or anything see-through is solid
		${F.snowLocal ? '' : `if ( exPd > 0.004 ) {
			diffuseColor.rgb *= 1.0 - 0.13 * exPd * exSv;
			normal = normalize( normal + ( viewMatrix * vec4( exPg, 0.0 ) ).xyz * exSv );
		}`}
	}`).replace('#include <transmission_fragment>', THREE.ShaderChunk.transmission_fragment.replace('material.transmission = transmission;', 'material.transmission = transmission * ( 1.0 - exSvK ); // none where snow lies'))
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
	totalEmissiveRadiance *= 1.0 - 0.9 * exSvK; // snow covers a glow painted on the surface`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	#if NUM_DIR_LIGHTS > 0
	if ( exSvK > 0.0 && exSnowSheen > 0.0 ) {
		// Satin: a wide, soft lobe round the sun's reflection, stronger in the smoother patches, plus the brighter
		// rim that soft fibrous surfaces show looking across them. Only in direct light (none arrives in shadow).
		vec3 exV = normalize( vViewPosition ), exL = directionalLights[ 0 ].direction, exH = normalize( exL + exV );
		float exNL = max( dot( normal, exL ), 0.0 ), exNV = max( dot( normal, exV ), 0.0 );
		float exLit = clamp( dot( reflectedLight.directDiffuse, vec3( 0.33 ) ) / max( 1e-4, dot( material.diffuseColor * directionalLights[ 0 ].color, vec3( 0.33 ) ) * 0.05 ), 0.0, 1.0 );
		float exLobe = pow( max( dot( normal, exH ), 0.0 ), 7.0 ) * ( 0.5 + exSatN ) * 0.16 + pow( 1.0 - exNV, 3.0 ) * 0.08;
		totalEmissiveRadiance += directionalLights[ 0 ].color * ( exLobe * exNL * exLit * exSvK * exSnowSheen );
	}
	#endif`);
  }
  // Wet surfaces, puddles and the shine map (see WET_PARS).
  if (F.wet) {
    s = s.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	// Where this fragment is in the world, and which way the surface itself (not its relief) faces.
	vec3 exWp = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
	vec3 exNg = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
	float exMapV = 1.0, exMatteV = 0.0, exPudV = 0.0, exDampV = exPud.w, exDepth = 0.0;
${F.shine ? `	{
		// Shine map: white parts smoother, black parts keep the roughness and lose reflection; "wet" makes the white
		// parts standing water.
		float exA = texture2D( specularIntensityMap, vSpecularIntensityMapUv ).a;
		roughnessFactor *= 1.0 - exShine.x * exA * exShine.y;
		exMatteV = ( 1.0 - exA ) * exShine.y * exShine.w;
		exPudV = exA * exShine.y * exShine.z;
	}` : ''}
	if ( exPud2.x > 0.5 ) {
		// Puddles lie in the dips of a smooth height field laid out in metres on the ground, on level surfaces only;
		// the band round each one is damp.
		vec2 exQ = exWp.xz / exPud.y + exPud2.yz;
		float exHt = 0.6 * exVN( exQ ) + 0.28 * exVN( exQ * 2.13 + vec2( 7.1, 3.7 ) ) + 0.12 * exVN( exQ * 4.7 + vec2( 1.3, 9.2 ) );
		float exLevel = smoothstep( 0.9, 0.985, exNg.y );
		exDepth = exPud.x - exHt;
		float exEdge = max( 0.012, fwidth( exHt ) * 1.5 );
		exPudV = max( exPudV, smoothstep( 0.0, exEdge, exDepth ) * exLevel );
		exDampV = max( exDampV, smoothstep( - exPud.z, 0.0, exDepth ) * exLevel );
	}
	exDampV = max( exDampV, exPudV );
	{
		// Wet through: porous (rough, non-metal) surfaces go darker and richer, and every wet surface glossier.
		float exPor = smoothstep( 0.25, 0.8, roughnessFactor ) * ( 1.0 - metalnessFactor ) * exDampV;
		diffuseColor.rgb = pow( max( diffuseColor.rgb, 0.0 ), vec3( 1.0 + 0.55 * exPor ) ) * ( 1.0 - 0.3 * exPor );
		// Deeper water hides a little more of what is under it.
		diffuseColor.rgb *= 1.0 - 0.3 * exPudV * smoothstep( 0.0, 0.2, exDepth ) * ( 1.0 - metalnessFactor );
		roughnessFactor = mix( roughnessFactor, min( roughnessFactor, max( 0.1, roughnessFactor * 0.4 ) ), exDampV );
		// Standing water: a level mirror over the surface's relief (ringed by raindrops when it rains).
		roughnessFactor = mix( roughnessFactor, 0.03, exPudV );
		vec3 exFlatN = nonPerturbedNormal;
		if ( exRain > 0.0 && exPudV > 0.01 ) {
			vec2 exR = ( exRings( exWp.xz * 2.6, exTime * 1.1, 0.0 ) + exRings( exWp.xz * 4.3 + 11.3, exTime * 1.35, 5.0 ) ) * 0.5 * exRain;
			exR *= 1.0 / ( 1.0 + length( vViewPosition ) * 0.06 );
			exFlatN = normalize( nonPerturbedNormal + ( viewMatrix * vec4( exR.x, 0.0, exR.y, 0.0 ) ).xyz );
		}
		normal = normalize( mix( normal, exFlatN, max( exPudV, exDampV * 0.25 ) ) );
	}`)
    // Reflectivity: matte parts of the shine map lose it; water has its own (2 % face-on, a mirror at a low angle).
    .replace('#include <lights_physical_fragment>', `${F.shine ? THREE.ShaderChunk.lights_physical_fragment.replace('texture2D( specularIntensityMap, vSpecularIntensityMapUv ).a', '( 1.0 - exMatteV )') : '#include <lights_physical_fragment>'}
	// Reflectiveness of the water (|exPud2.w|): 1 is real water (2 % face-on, a mirror at a low angle); below that
	// it fades out, above it the face-on share rises towards a mirror.
	float exRf = abs( exPud2.w );
	float exRo = max( exRf - 1.0, 0.0 );
	material.specularColor = mix( material.specularColor, vec3( 0.02 * min( exRf, 1.0 ) + 0.6 * exRo * exRo ), exPudV * ( 1.0 - metalnessFactor ) );
	material.specularF90 = mix( material.specularF90, min( exRf, 1.0 ), exPudV );`)
    // Puddles mirror what stands around them: the viewer's planar reflection, where there is one at this height.
    .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance *= mix( 1.0, 1.0 - exMatteV, metalnessFactor );
	if ( exMirrorInfo.x > 0.5 && exPud2.w > 0.0 && exPudV > 0.01 ) {
		vec4 exMq = exMirrorMat * vec4( exWp, 1.0 );
		// Rings on the water wobble what it mirrors.
		vec2 exMuv = exMq.xy / max( exMq.w, 1e-4 ) + ( normal.xy - nonPerturbedNormal.xy ) * 0.1;
		// (Ground a little above or below the mirror's plane still uses it, slightly displaced; further off, the sky.)
		float exMk = exPudV * ( 1.0 - smoothstep( 0.35, 0.8, abs( exWp.y - exMirrorInfo.y ) ) ) * step( 0.0, exMq.w );
		// Where the mirror picture is empty (open sky), the sky's own reflection stays.
		vec4 exMc = texture2D( exMirror, clamp( exMuv, 0.001, 0.999 ) );
		radiance = radiance * ( 1.0 - exMk * exMc.a ) + exMc.rgb * exMk;
	}
#endif`);
  }
  s = s.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
// An HDRI does two jobs at once: it is the picture a surface mirrors, and it is the light falling on the
// scene. Indoors the second is usually wrong - the room is lit by an outdoor sky that the walls would in
// truth have blocked. The light half is scaled here. Floors and benchtops also drop the outdoor sun from
// the mirrored picture; walls and glass face sideways and keep it. Sunlight that actually
// reaches the surface, through a window, still glints. The room's own reflection is a separate pass.
#if defined( USE_ENVMAP ) && defined( RE_IndirectDiffuse )
	iblIrradiance *= exEnvLight;
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance *= exReflect;
	#ifdef USE_CLEARCOAT
	clearcoatRadiance *= exReflect;
	#endif
	{
		float exUp = smoothstep( 0.55, 0.92, dot( geometryNormal, viewMatrix[1].xyz ) );
		radiance *= 1.0 - exInside * exUp;
		#ifdef USE_CLEARCOAT
		clearcoatRadiance *= 1.0 - exInside * exUp;
		#endif
	}
#endif
#if defined( EX_SSS ) && defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
	reflectedLight.indirectDiffuse += getIBLIrradiance( - geometryNormal ) * RECIPROCAL_PI * material.diffuseColor * exSSSColor * exSSSParams.z * 0.5;
#endif`);
  if (F.sss) {
    s = s.replace('#include <lights_physical_pars_fragment>', chunkCache.pars)
      .replace('#include <lights_fragment_begin>', chunkCache.begin);
  }
  // Colour map: hue, saturation, brightness, contrast, and a large-scale variation that hides the repeat.
  if (F.tex) {
    s = s.replace('#include <map_fragment>', `#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	{
		vec3 exC = sampledDiffuseColor.rgb;
		if ( exTexB.x > 0.0 ) {
			float exM1 = dot( texture2D( map, vMapUv * 0.173 + vec2( 0.37, 0.11 ) ).rgb, vec3( 0.3333 ) );
			float exM2 = dot( texture2D( map, vMapUv * 0.041 + vec2( 0.71, 0.53 ) ).rgb, vec3( 0.3333 ) );
			float exAvg = dot( texture2D( map, vMapUv, 20.0 ).rgb, vec3( 0.3333 ) ) + 1e-4;
			exC *= mix( 1.0, clamp( ( exM1 * 0.5 + exM2 * 0.5 ) / exAvg, 0.55, 1.6 ), exTexB.x );
		}
		if ( exTexA.x != 0.0 ) {
			// Turn the colour about the grey axis.
			vec3 exK = vec3( 0.57735 ); float exCs = cos( exTexA.x ), exSn = sin( exTexA.x );
			exC = exC * exCs + cross( exK, exC ) * exSn + exK * dot( exK, exC ) * ( 1.0 - exCs );
		}
		float exL = dot( exC, vec3( 0.2126, 0.7152, 0.0722 ) );
		exC = max( mix( vec3( exL ), exC, exTexA.y ), 0.0 );
		exC = 0.18 * pow( exC / 0.18, vec3( exTexA.w ) ) * exTexA.z;
		sampledDiffuseColor.rgb = max( exC, 0.0 );
	}
	diffuseColor *= sampledDiffuseColor;
#endif`);
    s = s.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
#ifdef USE_ROUGHNESSMAP
	roughnessFactor = roughness * clamp( ( texelRoughness.g - 0.5 ) * exTexB.y + 0.5, 0.0, 1.0 );
#endif`);
  }
  // Water: ripples that drift across the surface, laid out in world space so every pool and pond matches.
  if (F.water) {
    s = s.replace('#include <normal_fragment_maps>', `#ifdef USE_NORMALMAP_TANGENTSPACE
	{
		vec3 exUpW = inverseTransformDirection( normal, viewMatrix );
		float exFlat = smoothstep( 0.55, 0.9, abs( exUpW.y ) );
		vec2 exP = exWPos.xz / max( exWater.x, 0.05 );
		float exT = exTime * exWater.y;
		vec2 exA = texture2D( normalMap, exP + vec2( 0.031, 0.017 ) * exT ).xy * 2.0 - 1.0;
		vec2 exB = texture2D( normalMap, exP * 1.83 + vec2( -0.023, 0.029 ) * exT + 0.37 ).xy * 2.0 - 1.0;
		vec2 exD = texture2D( normalMap, exP * 0.29 + vec2( 0.007, -0.011 ) * exT + 0.71 ).xy * 2.0 - 1.0;
		vec2 exS = ( exA + exB * 0.6 + exD * 0.8 ) * exWater.z * exFlat;
		// Ripples flatten with distance, so far water does not sparkle into noise.
		exS *= 1.0 / ( 1.0 + length( vViewPosition ) * 0.012 );
		vec3 exNW = normalize( vec3( exS.x, sign( exUpW.y ), exS.y ) );
		normal = normalize( mix( normal, normalize( ( viewMatrix * vec4( exNW, 0.0 ) ).xyz ), exFlat ) );
	}
#endif`);
  }
  if (F.glass || F.water) {
    s = s.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	{
		float exCv = max( abs( dot( normal, geometryViewDir ) ), 0.02 );
		float exF = exFresnel( exCv, exGlass.x );
		float exF0 = pow( ( exGlass.x - 1.0 ) / ( exGlass.x + 1.0 ), 2.0 );
		float exFs = exF0 + ( 1.0 - exF0 ) * pow( 1.0 - exCv, 5.0 );
${F.water ? `		// Looking down you see into the water; at a low angle it mirrors the sky. Depth takes the water's colour.
		float exK = min( exF / max( exFs, 1e-3 ), 2.0 );
		float exTr = exp( - exWater.w / max( exCv, 0.15 ) );
		exBody = 1.0 - exTr;
		exAlpha = 1.0 - ( 1.0 - exF ) * exTr;`
    : `		// A pane reflects from both of its faces, so it mirrors about twice as much as one surface.
		float exR = 2.0 * exF / ( 1.0 + exF );
		float exK = min( exR / max( exFs, 1e-3 ), 2.5 ) * exGlass.z;
		exAlpha = 1.0 - exGlass.y * ( 1.0 - min( exR * exGlass.z, 1.0 ) );`}
${F.snow ? '		exK = mix( exK, 1.0, exSvK ); exAlpha = mix( exAlpha, 1.0, exSvK );' : ''}
		reflectedLight.indirectSpecular *= exK;
		reflectedLight.directSpecular *= exK;
	}`);
    s = s.replace('#include <opaque_fragment>', `#include <opaque_fragment>
${F.water ? '	gl_FragColor = vec4( totalSpecular + totalDiffuse * exBody + totalEmissiveRadiance, exAlpha );'
    : '	if ( exGlass.y > 0.0 ) gl_FragColor.a = exAlpha;'}`);
  }
  return s;
}
const texActive = (p) => p.hue !== 0 || p.sat !== 1 || p.bright !== 1 || p.contrast !== 1 || p.vary > 0 || p.rc !== 1;
// Attach (once) and sync the extension uniforms from m.userData.ex. Recompiles only when a feature turns on or off.
// The scene-wide scale on how much the environment LIGHTS the model, as opposed to how much it is mirrored
// in it. The scale lives in the shader extension, which most materials do not carry, so the first time the
// scale leaves 1 every standard material in the model picks the extension up. Putting it back to 1 leaves
// them patched and makes no difference to what is drawn.
// The value is a shared uniform, so changing it is free; the traverse below exists only to patch materials
// that have not been patched yet, which is a one-time job per model. Keeping them apart is what lets the
// indoor sky be handed over continuously instead of in steps: portals.takeover() used to wait until the
// share had moved 0.02 before calling this, because every call walked every mesh in the building.
let envPatchedRoot = null;
export function setEnvLight(root, v) {
  SHARED.envLight.value = v;
  if (v > 0.999 || envPatchedRoot === root) return;
  envPatchedRoot = root;
  const seen = new Set();
  root?.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (!m || seen.has(m) || !m.isMeshStandardMaterial || EX.has(m)) continue;
      seen.add(m); patchEx(m);
    }
  });
}

export function patchEx(m) {
  let u = EX.get(m);
  if (!u) {
    u = { exReflect: { value: 1 }, exSSSColor: { value: new THREE.Color() }, exSSSParams: { value: new THREE.Vector4() },
      exTexA: { value: new THREE.Vector4(0, 1, 1, 1) }, exTexB: { value: new THREE.Vector4(0, 1, 0, 0) },
      exGlass: { value: new THREE.Vector4(1.5, 0, 1, 0) }, exWater: { value: new THREE.Vector4(3, 1, 0.4, 0.8) }, exShine: { value: new THREE.Vector4(0.6, 1, 0, 0.7) },
      exPud: { value: new THREE.Vector4(0, 2.5, 0.1, 0) }, exPud2: { value: new THREE.Vector4(0, 0, 0, 1) }, exSnow: { value: new THREE.Vector4(0, 0, 0, 0) }, exCarTop: { value: null }, exCarRect: { value: new THREE.Vector4(0, 0, 1, 0) }, F: {}, key: '' };
    EX.set(m, u);
    m.onBeforeCompile = (sh) => {
      for (const k of ['exReflect', 'exSSSColor', 'exSSSParams', 'exTexA', 'exTexB', 'exGlass', 'exWater', 'exShine', 'exPud', 'exPud2', 'exSnow']) sh.uniforms[k] = u[k];
      sh.uniforms.exSnowSheen = SHARED.snowSheen; sh.uniforms.exSnowRoad = SHARED.snowRoad; sh.uniforms.exSnowRoadAmt = SHARED.snowRoadAmt; sh.uniforms.exCarTop = u.exCarTop; sh.uniforms.exCarRect = u.exCarRect; sh.uniforms.exPrint = SHARED.print; sh.uniforms.exPrintRect = SHARED.printRect; sh.uniforms.exSnowRoof = SHARED.snowRoof; sh.uniforms.exSnowRect = SHARED.snowRect;
      sh.uniforms.exShadowRange = SHARED.shadowRange; sh.uniforms.exTime = SHARED.time;
      sh.uniforms.exMirror = SHARED.mirror; sh.uniforms.exMirrorMat = SHARED.mirrorMat; sh.uniforms.exMirrorInfo = SHARED.mirrorInfo; sh.uniforms.exRain = SHARED.rain;
      sh.uniforms.exEnvLight = SHARED.envLight;
      sh.uniforms.exInside = SHARED.inside;
      sh.uniforms.exDay = SHARED.day;
      sh.fragmentShader = exFragment(sh.fragmentShader, u.F);
      // The baked daylight rides in a vertex attribute. Where nothing has been baked the attribute is
      // absent, which WebGL reads as zero, so this is safe on every mesh whether or not it was in the bake.
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aSky;\nvarying float vSky;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvSky = aSky;');
      if (u.F.snow && u.F.snowLocal) sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vExObj;')
        .replace('#include <common>', '#include <common>\nattribute vec3 exLocal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvExObj = exLocal;');
      if (u.F.water) sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 exWPos;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n\texWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    };
    m.customProgramCacheKey = () => '3dbld-ex' + u.key;
    m.needsUpdate = true;
  }
  const p = exOf(m); m.userData.ex = p;
  u.exReflect.value = p.reflect; u.exShine.value.set(p.gloss, p.shineStr, p.shineWet, p.matte);
  const pudOn = p.pud > 0.001, seed = p.pudSeed || 0;
  u.exPud.value.set(pudOn ? pudLevel(Math.min(0.97, p.pud)) : -1, Math.max(0.05, p.pudSize * 0.5), 0.004 + 0.05 * p.pudEdge, p.damp);
  u.exPud2.value.set(pudOn ? 1 : 0, (seed * 37.17) % 211, (seed * 91.73) % 193, (p.mirror ? 1 : -1) * (0.001 + Math.min(2, Math.max(0, p.pudRefl ?? 1))));
  u.exSSSColor.value.set(p.sssColor);
  u.exSSSParams.value.set(p.sss, p.soft, p.trans, Math.max(0.001, p.thick));
  u.exTexA.value.set(p.hue * DEG, p.sat, p.bright, p.contrast);
  u.exTexB.value.set(p.vary, p.rc, 0, 0);
  const water = p.water > 0;
  setWater(m, water);
  // Glass: index of refraction, how much the pane lets through (fast glass with a neutral tint), reflectivity.
  const fg = m.userData.fastGlass;
  u.exGlass.value.set(water ? 1.333 : Math.max(1.01, m.ior || 1.5), fg?.aT || 0, 1, 0);
  u.exWater.value.set(p.wSize, p.wSpeed, p.wHeight, p.wMurk);
  const shine = !!m.specularIntensityMap?.userData?.shine;
  const wet = !water && (shine || pudOn || p.damp > 0.001);
  // Standing water that mirrors its surroundings tells the viewer which meshes it is on, each frame it is drawn.
  const mirrors = wet && p.mirror && (pudOn || (shine && p.shineWet > 0.3));
  if (water) m.onBeforeRender = p.wSpeed > 0 && p.wHeight > 0 ? () => { SHARED.waterSeen = true; } : () => {};
  else if (mirrors) m.onBeforeRender = (r, sc, cam, geo, obj) => { if (!SHARED.inMirror) SHARED.mirrorSeen.add(obj); };
  else if (m.userData.hadWater || m.userData.hadMirror) { m.onBeforeRender = () => {}; delete m.userData.hadWater; delete m.userData.hadMirror; }
  if (water) m.userData.hadWater = true;
  if (mirrors) m.userData.hadMirror = true;
  const F = { sss: sssActive(p), tex: texActive(p), water, glass: !water && (!!m.userData.glass || !!fg || m.transmission > 0), wet, shine: wet && shine };
  F.snow = SHARED.snowOn && !F.water && !(m.transparent && m.opacity < 0.05) && !(m.emissiveIntensity > 0 && m.emissive.getHex() > 0 && !m.emissiveMap); // lamps and screens stay clear; a glow painted on in places (a car's neon trim) is snowed over
  F.snowLocal = F.snow && !!m.userData.snowLocal;
  F.road = F.snow && !F.snowLocal && isRoad(m);
  u.exSnow.value = SHARED.snow.value; // one amount for every material; leaves get their own copy below
  if (F.snow && (m.alphaTest > 0 || /leaf|leaves|foliage|bush|hedge|shrub|palm|fern|ivy|tree(?! ?trunk)/i.test(m.name))) u.exSnow.value = SHARED.snowLeaf;
  const key = (F.sss ? '-sss' : '') + (F.tex ? '-tex' : '') + (F.water ? '-water' : '') + (F.glass ? '-glass' : '') + (F.wet ? '-wet' : '') + (F.shine ? '-shine' : '') + (F.snow ? '-snow' : '') + (F.snowLocal ? 'L' : '') + (F.road ? 'R' : '');
  if (key !== u.key) { u.key = key; u.F = F; m.needsUpdate = true; }
  return m;
}
// Water is drawn as its own reflections plus its body colour, over what lies beneath (never as refraction).
function setWater(m, on) {
  if (on === !!m.userData.waterOn) return;
  if (on) {
    if (m.userData.fastGlass) setFastGlass(m, false);
    m.transmission = 0; m.transparent = true; m.opacity = 1; m.depthWrite = false;
    m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
    m.userData.glass = true; m.userData.waterOn = true;
  } else {
    m.transparent = false; m.depthWrite = true; m.blending = THREE.NormalBlending; m.blendSrcAlpha = null; m.blendDstAlpha = null;
    m.userData.glass = false; delete m.userData.waterOn;
  }
  m.needsUpdate = true;
}
export const isPatched = (m) => EX.has(m);

// A shine map from any picture: three reads reflectivity from a texture's alpha, but people paint shine maps in
// grey (white shiny, black matte), so the brightness becomes the alpha (the other way round with invert). The
// picture as given is kept so it can be turned round again; pictures over 2048 px are scaled down.
export function shineFromImage(tex, invert = false) {
  const src = tex.userData.shineSrc || tex.image;
  if (!src?.width) return tex;
  const k = Math.min(1, 2048 / Math.max(src.width, src.height)), w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h);
  const id = x.getImageData(0, 0, w, h), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) * (d[i + 3] / 255);
    d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = invert ? 255 - y : y;
  }
  x.putImageData(id, 0, 0);
  tex.userData.shineSrc = src; tex.userData.shine = true; tex.userData.shineInv = !!invert;
  tex.image = cv; tex.colorSpace = THREE.NoColorSpace; tex.premultiplyAlpha = false; tex.needsUpdate = true;
  return tex;
}

// Box projection: rewrite UVs in metres from dominant normal axis (non-indexed geometry for clean seams).
export function boxUV(geo, scale = 1) {
  if (geo.index) geo = geo.toNonIndexed();
  geo.computeVertexNormals && !geo.attributes.normal && geo.computeVertexNormals();
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3(), tmp = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    fn.subVectors(c, b).cross(tmp.subVectors(a, b)).normalize();
    if (nor) { fn.set(0, 0, 0); for (let k = 0; k < 3; k++) fn.add(tmp.fromBufferAttribute(nor, i + k)); fn.normalize(); }
    const ax = Math.abs(fn.x), ay = Math.abs(fn.y), az = Math.abs(fn.z);
    for (let k = 0; k < 3; k++) {
      const p = [a, b, c][k];
      let u, v;
      if (ay >= ax && ay >= az) { u = p.x; v = fn.y > 0 ? -p.z : p.z; }
      else if (ax >= az) { u = fn.x > 0 ? -p.z : p.z; v = p.y; }
      else { u = fn.z > 0 ? p.x : -p.x; v = p.y; }
      uv[(i + k) * 2] = u * scale; uv[(i + k) * 2 + 1] = v * scale;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// Ground shader patch: optional anti-tiling of the albedo and a radial fade into the fog/horizon colour,
// so a finite site disc blends into the sky instead of ending in a hard edge.
export function groundShader(m, { antiTile = false, fade = null } = {}) {
  const uFade = { value: new THREE.Vector4(fade?.cx || 0, fade?.cz || 0, fade?.r0 ?? 1e6, fade?.r1 ?? 2e6) };
  m.userData.fadeUniform = uFade;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFade = uFade;
    if (antiTile) sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
#ifdef USE_MAP
  vec4 sA = texture2D( map, vMapUv );
  vec4 sB = texture2D( map, vMapUv * 0.231 + vec2( 0.37, 0.11 ) );
  vec4 sC = texture2D( map, vMapUv * 0.043 + vec2( 0.71, 0.53 ) );
  float macro = dot( sC.rgb, vec3( 0.3, 0.6, 0.1 ) ) * 3.2;
  vec4 sampledDiffuseColor = vec4( mix( sA.rgb, sB.rgb, 0.45 ) * mix( 0.8, 1.2, clamp( macro, 0.0, 1.0 ) ), 1.0 );
  diffuseColor *= sampledDiffuseColor;
#endif`);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvGW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;\nuniform vec4 uFade;')
      .replace('#include <fog_fragment>', `#include <fog_fragment>
#ifdef USE_FOG
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, smoothstep( uFade.z, uFade.w, length( vGW.xz - uFade.xy ) ) );
#endif`);
  };
  m.customProgramCacheKey = () => 'ground' + (antiTile ? '-at' : '');
  m.needsUpdate = true;
  return m;
}

// Fast glass: thin clear glazing drawn as reflections added over the background, with the background tinted by
// the glass colour through constant-colour blending, instead of three.js transmission (which re-renders the
// whole scene into an extra buffer every frame and roughly doubles frame cost).
const glassTint = (m) => {
  const t = m.color.clone();
  if (isFinite(m.attenuationDistance) && m.attenuationDistance > 0) {
    const e = Math.max(0, m.thickness) / m.attenuationDistance, a = m.attenuationColor;
    t.r *= Math.pow(Math.max(1e-4, a.r), e); t.g *= Math.pow(Math.max(1e-4, a.g), e); t.b *= Math.pow(Math.max(1e-4, a.b), e);
  }
  return t.multiplyScalar(0.92 * m.transmission);
};
const FG_KEYS = ['transmission', 'opacity', 'transparent', 'depthWrite', 'blending', 'blendSrc', 'blendDst', 'blendEquation', 'blendSrcAlpha', 'blendDstAlpha'];
export function setFastGlass(m, on) {
  if (!m || !m.isMeshPhysicalMaterial) return false;
  const st = m.userData.fastGlass;
  if (on && !st) {
    if (!(m.transmission > 0)) return false;
    const s = { color: m.color.getHex(THREE.LinearSRGBColorSpace), blendColor: m.blendColor.getHex(THREE.LinearSRGBColorSpace) };
    for (const k of FG_KEYS) s[k] = m[k];
    m.userData.fastGlass = s;
    const frosted = m.roughness >= 0.25 || m.transmission < 0.5;
    if (frosted) { m.transmission = 0; m.transparent = true; m.depthWrite = false; m.opacity = 0.55; m.blending = THREE.NormalBlending; }
    else {
      const tint = glassTint(m);
      m.transmission = 0; m.transparent = true; m.depthWrite = false;
      m.color.setRGB(0, 0, 0); m.opacity = 1;
      m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
      m.blendSrc = THREE.OneFactor; m.blendDst = THREE.ConstantColorFactor; m.blendColor.copy(tint);
      m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
      // Near-colourless glass: what it lets through is worked out per pixel, so the view behind dims as the
      // reflection grows towards grazing angles. Tinted glass keeps its colour filter (one tint for the pane).
      if (Math.max(tint.r, tint.g, tint.b) - Math.min(tint.r, tint.g, tint.b) < 0.1) { s.aT = (tint.r + tint.g + tint.b) / 3; m.blendDst = THREE.OneMinusSrcAlphaFactor; }
    }
    m.userData.glass = true; m.needsUpdate = true;
    patchEx(m);
    return true;
  }
  if (!on && st) {
    for (const k of FG_KEYS) m[k] = st[k];
    m.color.setHex(st.color, THREE.LinearSRGBColorSpace); m.blendColor.setHex(st.blendColor, THREE.LinearSRGBColorSpace);
    delete m.userData.fastGlass; m.needsUpdate = true;
    patchEx(m);
    return true;
  }
  return !!st;
}
// Edit a material's real properties even while it is displayed as fast glass.
export function withRealGlass(m, fn) {
  const fast = !!m.userData.fastGlass;
  if (fast) setFastGlass(m, false);
  try { fn(m); } finally { if (fast) setFastGlass(m, true); }
}
// The material's real (not fast-glass display) colour, transmission and opacity.
export function realProps(m) {
  const st = m.userData.fastGlass;
  if (!st) return { color: m.color, transmission: m.transmission, opacity: m.opacity, transparent: m.transparent };
  return { color: new THREE.Color().setHex(st.color, THREE.LinearSRGBColorSpace), transmission: st.transmission, opacity: st.opacity, transparent: st.transparent };
}

// Lying snow on everything under the open sky: amount 0 (none) to 1. Turning it on or off touches every material of
// the model once (their programs are rebuilt); changing the amount afterwards costs nothing.
SHARED.snowLeaf = new THREE.Vector4(0, 1, 0, 0);
SHARED.snowSheen = { value: 0.35 };
SHARED.snowRoad = { value: null }; SHARED.print = { value: null }; SHARED.printRect = { value: new THREE.Vector4(0, 0, 1, 0) }; SHARED.snowRoadAmt = { value: 0.15 };
// Roads, by the material's name (the material editor can mark one by hand with userData.road true or false).
export const ROAD_RE = /road|asphalt|tarmac|bitumen|street|carriageway|driveway|highway|motorway/i;
export const isRoad = (m) => m?.userData?.road ?? ROAD_RE.test(m?.name || '');
// A placed object's own frame for snow: every part gets its points in the object's frame (attribute exLocal, so
// the snow pattern and the test below hold together across parts, and travel with the object), and a map of the
// object's highest surface over each spot, seen from above in that frame and counting glass, so that only what is
// on top gets snow. Worked out once per object, where it stands when the snow starts.
const _ray = new THREE.Raycaster();
function carTop(node) {
  if (node.userData.snowTop) return;
  node.updateWorldMatrix(true, true);
  const inv = node.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3(), box = new THREE.Box3(), meshes = [];
  node.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes.position || o.name.startsWith('__')) return;
    meshes.push(o);
    m.multiplyMatrices(inv, o.matrixWorld);
    const P = o.geometry.attributes.position, L = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(m); L[i * 3] = v.x; L[i * 3 + 1] = v.y; L[i * 3 + 2] = v.z; box.expandByPoint(v); }
    o.geometry.setAttribute('exLocal', new THREE.BufferAttribute(L, 3));
  });
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3()), nx = Math.max(8, Math.min(96, Math.round(size.x / 0.05))), nz = Math.max(8, Math.min(160, Math.round(size.z / 0.05)));
  const data = new Float32Array(nx * nz * 4), up = new THREE.Vector3(0, 1, 0).transformDirection(node.matrixWorld), down = up.clone().negate();
  _ray.far = size.y + 2;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    v.set(box.min.x + (i + 0.5) / nx * size.x, box.max.y + 1, box.min.z + (j + 0.5) / nz * size.z).applyMatrix4(node.matrixWorld);
    _ray.set(v, down);
    const h = _ray.intersectObjects(meshes, false)[0];
    data[(j * nx + i) * 4] = h ? h.point.applyMatrix4(inv).y : -1e4;
  }
  const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
  node.userData.snowTop = { tex, rect: new THREE.Vector4(box.min.x, box.min.z, size.x, size.z) };
  Object.defineProperty(node.userData, 'snowTop', { enumerable: false }); // not saved with the scene
}
// scan: look again for materials that arrived since (objects placed while it snows).
export function setSnow(root, amount, seed = 0, scan = false) {
  const on = amount > 0.001;
  SHARED.snow.value.x = amount; SHARED.snowLeaf.x = amount;
  for (const v of [SHARED.snow.value, SHARED.snowLeaf]) { v.z = (seed * 37.17) % 211; v.w = (seed * 91.73) % 193; }
  if (on === SHARED.snowOn && !(on && scan)) return;
  SHARED.snowOn = on;
  const seen = new Set();
  root?.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    let local; // part of a placed object: these can be moved and driven
    for (const m of [].concat(o.material)) {
      if (!m || seen.has(m) || !m.isMeshStandardMaterial) continue;
      seen.add(m);
      if (on && EX.get(m)?.F.snow) continue; // already done
      if (local === undefined) { local = null; for (let p = o; p && p !== root; p = p.parent) if (p.userData.prop) { local = p; break; } }
      if (local) { m.userData.snowLocal = true; if (on) carTop(local); }
      if (on || EX.has(m)) patchEx(m);
      if (local && on) { const u = EX.get(m), t = local.userData.snowTop; if (u && t) { u.exCarTop.value = t.tex; u.exCarRect.value.copy(t.rect); } }
    }
  });
}
