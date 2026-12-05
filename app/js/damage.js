// Damage, for walk mode when it is switched on: windows shatter and fall as shards (whole panes, or a hole in
// big storefront and curtain-wall glass), walls crater under repeated fire, vehicles dent, smoke, catch fire
// and explode, flipping with a small rigid-body simulation against the building and the ground, and people and
// animal figures rock when hit and then break apart into tumbling pieces of their own surface.
// repair() puts every mesh, material and transform back exactly as it was.
import * as THREE from 'three';
import { decalGeometry } from './combat.js';
import { storeKey, lsGet, lsSet } from './storage.js';

const KEY = storeKey('damage');
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const rand = (a, b) => a + Math.random() * (b - a);
const see = (m) => !!m && (m.transmission > 0 || (m.transparent && m.opacity < 0.95) || !!m.userData?.glass || !!m.userData?.fastGlass);
const matAt = (o, i) => (Array.isArray(o.material) ? o.material[i ?? 0] : o.material);
const smooth = (t) => t * t * (3 - 2 * t);

// ---------- Which objects are vehicles, people and animals ----------
// By name and by size, before parts are merged for speed, so each one stays its own set of meshes.
// Vehicles: car, truck, van, bus, sedan… ("car park", "carport", "parking bay" and the like are not vehicles).
// Figures: people (person, man, woman, child, pedestrian, scale figure…) and animals (dog, cat, horse, bird…);
// "cat ladder", "man door", "dog house", "bird bath" and signs are not figures.
const CAR = /(^|[^a-z])(cars?|vehicles?|automobiles?|trucks?|vans?|minivans?|suvs?|sedans?|saloons?|taxis?|jeeps?|pickups?|hatchbacks?|coupes?|buses|bus|lorry|lorries|wagons?|cabriolets?|convertibles?|roadsters?|limousines?)([^a-z]|$)/;
const NOT_CAR = /(^|[^a-z])(park(?!ed)|carpark|port|carport|wash|lift|garage|space|bay|stop|shelter|lane|charg|sign|mark|line|spot|stall|ramp|deck|elevator|lot|showroom|dealer|museum|wheelchair|toy|icon|logo|symbol|label)/;
const PERSON = /(^|[^a-z])(persons?|people|humans?|man|men|woman|women|child|children|kids?|boys?|girls?|figures?|pedestrians?|mannequins?|guys?|lady|ladies|adults?|teens?|teenagers?|toddlers?|babies|baby|walkers?|workers?|shoppers?|tourists?|visitors?|crowd|businessman|businesswoman|businessmen|joggers?|runners?|cyclists?|passers?by)([^a-z]|$)/;
const ANIMAL = /(^|[^a-z])(animals?|dogs?|cats?|horses?|cows?|cattle|sheep|goats?|pigs?|deer|birds?|ducks?|goose|geese|swans?|pigeons?|chickens?|hens?|rabbits?|bunny|bunnies|fox|foxes|bears?|lions?|tigers?|elephants?|giraffes?|zebras?|squirrels?|pets?|puppy|puppies|kittens?|pony|ponies|donkeys?|camels?|wildlife|livestock|seagulls?|gulls?|owls?|parrots?|crows?|sparrows?|wolf|wolves|kangaroos?|monkeys?)([^a-z]|$)/;
const NOT_FIG = /(^|[^a-z])(ladder|door|hole|house|bath|feeder|flap|eye|walk(?!ing|er)|gate|kennel|cage|run(?!n)|sign|icon|logo|symbol|label|toilet|wc|restroom|room|changing|lift|elevator|seat(?!ed)|chair|bed|bowl|food|shelter|crossing|bay|space|lane|lot|park(?!ed)|area|zone|hatch|cave|wall|flow|rail|load)/;
const PLURAL = /(^|[^a-z])(cars|vehicles|automobiles|trucks|vans|buses|taxis|traffic|people|persons|humans|men|women|children|kids|figures|pedestrians|crowd|animals|dogs|cats|birds|horses|cows|cattle|sheep|wildlife|livestock|pets|entourage)([^a-z]|$)/;
const words = (n) => (n || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.:#/]+/g, ' ').toLowerCase();
export function isCarName(name) { const s = words(name); return CAR.test(s) && !NOT_CAR.test(s); }
export function kindOfName(name) {
  const s = words(name);
  if (CAR.test(s) && !NOT_CAR.test(s)) return 'car';
  if (NOT_FIG.test(s)) return null;
  if (PERSON.test(s)) return 'person';
  if (ANIMAL.test(s)) return 'animal';
  return null;
}
const FITS = {
  car: (s) => s.long <= 13 && s.short <= 3.8 && s.h <= 4.8 && s.h >= 0.3,
  person: (s) => s.h >= 0.3 && s.h <= 2.6 && s.long <= 2.6,
  animal: (s) => s.h >= 0.05 && s.h <= 4 && s.long <= 6 && s.short <= 3,
  figure: (s) => s.h >= 0.05 && s.h <= 4 && s.long <= 6 && s.short <= 3,
};
const fits = (s, kind = 'car') => !!s && FITS[kind](s);
function dims(box, unit = 1, upZ = false) {
  const sz = box.getSize(new THREE.Vector3()).multiplyScalar(unit);
  const h = upZ ? sz.z : sz.y, a = sz.x, b = upZ ? sz.y : sz.z;
  return { h, long: Math.max(a, b), short: Math.min(a, b) };
}

// Plants (trees, shrubs, hedges, grasses, flowers… found by object or material name): you walk and drive
// straight through them (userData.plant; the walk, drive and walker rays skip them, shots still hit them).
// Planters and pots stay solid, and so does anything flat and wide enough to be a lawn you stand on.
const PLANT = /(^|[^a-z])(trees?|plants?|planting|shrubs?|shrubbery|bush(es)?|hedges?|hedging|foliage|leaf|leaves|grass(es)?|tussocks?|flowers?|blossoms?|palms?|ferns?|vegetation|canopy|canopies|ivy|vines?|creepers?|bamboo|cactus|cacti|succulents?|bark|trunks?|branch(es)?|twigs?|conifers?|pines?|oaks?|birch(es)?|maples?|cypress(es)?|olives?|topiary|greenery|reeds?|weeds?|groundcover|flax|kowhai|pohutukawa|cabbage tree|nikau|ponga)([^a-z]|$)/;
const NOT_PLANT = /(^|[^a-z])(planters?|pots?|vases?|tubs?|troughs?|containers?|flower box(es)?|window box(es)?|beds?|lawn|turf|ground|terrain|soil|mulch|kerb|curb|edging|fence|trellis|pergola|car|vehicle)([^a-z]|$)/;
export function tagPlants(root, { unit = 1, upZ = false } = {}) {
  root.updateMatrixWorld(true);
  let n = 0;
  const box = new THREE.Box3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), nrm = new THREE.Vector3();
  const up = upZ ? 2 : 1;
  // A group of triangles is ground (a lawn, a grassed bank, a garden bed's surface) when it is wide, mostly
  // faces up, and is low for its size. Such parts stay solid even when they are named or textured as grass.
  const groundish = (o, from, count) => {
    const pos = o.geometry.attributes.position, idx = o.geometry.index;
    const tris = Math.floor(count / 3), stride = Math.max(1, Math.floor(tris / 60000));
    box.makeEmpty(); let area = 0, upArea = 0;
    const at = (k, v) => v.fromBufferAttribute(pos, idx ? idx.getX(k) : k).applyMatrix4(o.matrixWorld);
    for (let t = 0; t < tris; t += stride) {
      const k = from + t * 3;
      at(k, a); at(k + 1, b); at(k + 2, c);
      box.expandByPoint(a); box.expandByPoint(b); box.expandByPoint(c);
      nrm.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
      const ar = nrm.length(); if (!ar) continue;
      area += ar; if (Math.abs(nrm.getComponent(up)) / ar > 0.7) upArea += ar;
    }
    if (box.isEmpty() || !area) return false;
    const d = dims(box, unit, upZ);
    if (d.h < 0.15 && d.long > 2) return true;
    return d.long > 1.5 && d.short > 0.8 && upArea / area > 0.5 && d.h < Math.max(0.6, 0.2 * d.long);
  };
  root.traverse((o) => {
    if (!o.isMesh || o.userData.dmgCar || o.userData.dmgFig || !o.geometry?.attributes?.position) return;
    const chain = []; for (let p = o; p && p !== root.parent; p = p.parent) chain.push(words(p.name));
    const own = chain.join(' | ');
    const outer = chain[0] + ' ' + chain[chain.length - 1];
    if (NOT_PLANT.test(outer)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const named = PLANT.test(own);
    const total = (o.geometry.index || o.geometry.attributes.position).count;
    const groups = Array.isArray(o.material) && o.geometry.groups.length ? o.geometry.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const plantMats = new Set(); let solid = 0;
    for (const g of groups) {
      const mn = words(mats[g.materialIndex ?? 0]?.name);
      const isPlant = !NOT_PLANT.test(mn) && (named || PLANT.test(mn));
      if (isPlant && !groundish(o, g.start, Math.min(g.count, total - g.start))) plantMats.add(g.materialIndex ?? 0);
      else solid++;
    }
    if (!plantMats.size) return;
    if (!solid) o.userData.plant = true; else o.userData.plantMats = plantMats;
    n++;
  });
  return n;
}

// True when a raycast hit landed on a plant (a whole plant mesh, or a plant material of a mixed mesh).
export const isPlantHit = (h) => !!h && (h.object.userData.plant || !!h.object.userData.plantMats?.has(h.face?.materialIndex ?? 0));

// Tags vehicles (node userData.dmgCarRoot, meshes userData.dmgCar) and people and animals (node
// userData.dmgFigRoot + dmgFigKind, meshes userData.dmgFig) on a freshly loaded model.
// marks: { add: [rawPath], figures: [rawPath], remove: [rawPath] } from picks the user made or undid.
export function tagDestructibles(root, { unit = 1, upZ = false, marks = null } = {}) {
  const addCar = new Set(marks?.add || []), addFig = new Set(marks?.figures || []), remove = new Set(marks?.remove || []);
  const path = (o, p) => { o.userData.rawPath = p; o.children.forEach((c, i) => path(c, p + '.' + i)); };
  path(root, 'r');
  root.updateMatrixWorld(true);
  const measure = (o) => { const b = new THREE.Box3().setFromObject(o); return b.isEmpty() ? null : { box: b, ...dims(b, unit, upZ) }; };
  const cands = [];
  const visit = (o, ctx) => {
    if (o.isLight || o.isCamera || o.isInstancedMesh) return;
    const id = o.userData.rawPath;
    if (remove.has(id)) return;
    const manual = addCar.has(id) ? 'car' : addFig.has(id) ? 'figure' : null;
    const named = kindOfName(o.name), plural = !!named && PLURAL.test(words(o.name));
    const kind = manual || named || ctx;
    if (o.isSkinnedMesh && kind === 'car') return; // animated characters can be figures, not vehicles
    // A group named in the plural ("People", "Cars") holds several: its children are the candidates.
    if (o !== root && kind && (o.isMesh || o.children.length) && (manual || !plural || !o.children.length)) {
      const s = measure(o);
      if (s && (manual || fits(s, kind))) { cands.push({ o, s, manual: !!manual, kind }); return; }
    }
    const pass = ctx || (plural ? named : null);
    for (const c of o.children) visit(c, pass);
  };
  visit(root, false);
  // Parts of one vehicle or figure named separately (body, wheels, glass; head, legs) sit side by side and
  // overlap: join them, as long as the result is still the right size (two cars bumper to bumper stay two cars).
  const byParent = new Map();
  for (const c of cands) { const k = c.kind === 'car' ? 'car' : 'fig'; if (!byParent.has(c.o.parent)) byParent.set(c.o.parent, { car: [], fig: [] }); byParent.get(c.o.parent)[k].push(c); }
  const pad = 0.12 / (unit || 1);
  let cars = 0, figs = 0;
  for (const lists of byParent.values()) for (const list of [lists.car, lists.fig]) {
    const par = list.map((_, i) => i), box = list.map((c) => c.s.box.clone());
    const find = (i) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (list[i].manual || list[j].manual) continue;
      const a = find(i), b = find(j); if (a === b) continue;
      if (!box[a].clone().expandByScalar(list[i].kind === 'car' ? pad : pad * 0.4).intersectsBox(box[b])) continue;
      const u = box[a].clone().union(box[b]);
      if (!fits(dims(u, unit, upZ), list[a].kind)) continue;
      par[b] = a; box[a] = u;
    }
    const groups = new Map();
    list.forEach((c, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(c); });
    for (const [r, g] of groups) {
      const manual = g.some((c) => c.manual), kind = g[0].kind, d = dims(box[r], unit, upZ);
      if (kind === 'car') {
        if (!manual && d.long < 1.3) continue; // a loose wheel or mirror is not a vehicle
        cars++;
        for (const c of g) { c.o.userData.dmgCarRoot = cars; if (c.manual) c.o.userData.dmgManual = true; c.o.traverse((x) => { if (x.isMesh) x.userData.dmgCar = cars; }); }
      } else {
        if (!manual && kind === 'person' && d.h < 0.3) continue;
        figs++;
        for (const c of g) { c.o.userData.dmgFigRoot = figs; c.o.userData.dmgFigKind = kind; if (c.manual) c.o.userData.dmgManual = true; c.o.traverse((x) => { if (x.isMesh) x.userData.dmgFig = figs; }); }
      }
    }
  }
  return { cars, figures: figs };
}

// Oriented box of a vehicle on the ground plane (smallest rectangle around its vertices), from up to 4000 points.
function obbOf(meshes) {
  let total = 0; for (const m of meshes) total += m.geometry?.attributes?.position?.count || 0;
  if (!total) return null;
  const stride = Math.max(1, Math.ceil(total / 4000)), xs = [], zs = [], v = new THREE.Vector3();
  let y0 = Infinity, y1 = -Infinity;
  for (const m of meshes) {
    const P = m.geometry?.attributes?.position; if (!P) continue;
    m.updateWorldMatrix(true, false);
    for (let i = 0; i < P.count; i += stride) {
      v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld);
      xs.push(v.x); zs.push(v.z); if (v.y < y0) y0 = v.y; if (v.y > y1) y1 = v.y;
    }
  }
  let best = null;
  for (let deg = 0; deg < 90; deg++) {
    const a = THREE.MathUtils.degToRad(deg), c = Math.cos(a), s = Math.sin(a);
    let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
    for (let i = 0; i < xs.length; i++) {
      const u = xs[i] * c + zs[i] * s, w = -xs[i] * s + zs[i] * c;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (w < w0) w0 = w; if (w > w1) w1 = w;
    }
    const area = (u1 - u0) * (w1 - w0);
    if (!best || area < best.area) best = { area, c, s, u0, u1, w0, w1 };
  }
  const { c, s } = best, uc = (best.u0 + best.u1) / 2, wc = (best.w0 + best.w1) / 2;
  let U = new THREE.Vector3(c, 0, s), W = new THREE.Vector3(-s, 0, c), ex = (best.u1 - best.u0) / 2, ez = (best.w1 - best.w0) / 2;
  const center = new THREE.Vector3(uc * c - wc * s, (y0 + y1) / 2, uc * s + wc * c);
  if (ez > ex) { const t = U; U = W; W = t.negate(); const e = ex; ex = ez; ez = e; } // U along the length
  return { c: center, u: U, w: W, ex: Math.max(0.2, ex), ez: Math.max(0.2, ez), y0, y1 };
}

// ---------- Textures ----------
function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, srgb = true, wrap = false) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// Smooth value noise on a wrapping grid.
function noise2(n, seed = Math.random) {
  const g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = seed();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), tx = smooth(x - xi), ty = smooth(y - yi);
    const at = (i, j) => g[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}
function puffTexture(fire) {
  const S = 128, m = S / 2, [c, x] = canvas(S);
  if (fire) {
    // A soft tongue of flame: brighter low, thinning upward, broken up by noise; no hard edge anywhere.
    const img = x.createImageData(S, S), n1 = noise2(6), n2 = noise2(14);
    for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
      const dx = (xx - m) / m, dy = (y - m) / m, sy = dy < 0 ? dy * 0.62 : dy * 1.25; // taller above the centre (canvas y runs down)
      const r = Math.hypot(dx * 1.25, sy);
      let a = Math.exp(-r * r * 4.2) * (0.55 + 0.45 * n1(xx / 21, y / 21)) * (0.75 + 0.25 * n2(xx / 9, y / 9));
      const k = (y * S + xx) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = Math.min(1, a * 1.3) * 255;
    }
    x.putImageData(img, 0, 0); return tex(c, false);
  }
  const img = x.createImageData(S, S), n1 = noise2(8), n2 = noise2(16);
  const blobs = []; for (let i = 0; i < (fire ? 6 : 16); i++) { const a = rand(0, 6.28), d = rand(0, fire ? 10 : 20); blobs.push([m + Math.cos(a) * d, m + Math.sin(a) * d, rand(fire ? 22 : 16, fire ? 34 : 34)]); }
  for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
    let a = 0;
    for (const [bx, by, br] of blobs) { const d = Math.hypot(xx - bx, y - by) / br; if (d < 1) a += (1 - d * d) * (fire ? 0.45 : 0.32); }
    const nz = 0.55 * n1(xx / 16, y / 16) + 0.45 * n2(xx / 8, y / 8);
    a = Math.min(1, a) * (fire ? 0.7 + 0.3 * nz : 0.45 + 0.55 * nz);
    a *= smooth(Math.max(0, Math.min(1, (m - Math.hypot(xx - m, y - m)) / 18)));
    const k = (y * S + xx) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = a * 255;
  }
  x.putImageData(img, 0, 0); return tex(c, false);
}
// Crater: an albedo with an irregular hole into rough substrate, a chipped lighter rim and a soot halo, plus a
// matching normal map from the same height field so the hole reads as having depth.
function craterMaps() {
  const S = 256, m = S / 2, K = 22, rr = []; for (let i = 0; i < K; i++) rr.push(rand(0.7, 1.08));
  const outline = (a) => { const f = ((a / (Math.PI * 2)) + 1) % 1 * K, i = Math.floor(f), t = smooth(f - i); return rr[i % K] + (rr[(i + 1) % K] - rr[i % K]) * t; };
  const n1 = noise2(16), n2 = noise2(48);
  const H = new Float32Array(S * S);
  const [ca, xa] = canvas(S), A = xa.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x - m) / (m * 0.56), dy = (y - m) / (m * 0.56), d = Math.hypot(dx, dy), q = d / outline(Math.atan2(dy, dx));
    const a1 = n1(x / 16, y / 16), a2 = n2(x / 5.3, y / 5.3);
    let r = 0, g = 0, b = 0, al = 0, h = 0;
    if (q < 1) {
      const depth = Math.pow(1 - q * q, 0.75);
      h = -depth + (a2 - 0.5) * 0.35 * (0.3 + depth);
      const k = (0.42 + 0.5 * (1 - depth)) * (0.8 + 0.4 * a2);
      r = 0.6 * k; g = 0.57 * k; b = 0.53 * k; al = 1;
    } else if (q < 1.35 && a1 > 0.38 + (q - 1) * 1.6) {
      h = 0.06; const k = 0.88 + 0.2 * a2; r = 0.78 * k; g = 0.76 * k; b = 0.72 * k; al = 1; // spalled, lighter edge
    } else if (q < 2.1) {
      const t = (q - 1) / 1.1; al = 0.5 * Math.pow(1 - t, 1.6) * (0.55 + 0.45 * a1); r = 0.12; g = 0.11; b = 0.1; // soot and dust
    }
    H[y * S + x] = h;
    const k = (y * S + x) * 4; A.data[k] = Math.min(255, r * 255); A.data[k + 1] = Math.min(255, g * 255); A.data[k + 2] = Math.min(255, b * 255); A.data[k + 3] = al * 255;
  }
  xa.putImageData(A, 0, 0);
  const [cn, xn] = canvas(S), N = xn.createImageData(S, S), at = (x, y) => H[Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    // Rows run down the canvas while v runs up, so the v slope flips sign.
    const du = (at(x + 1, y) - at(x - 1, y)) * 9, dv = (at(x, y - 1) - at(x, y + 1)) * 9;
    const L = Math.hypot(du, dv, 1), k = (y * S + x) * 4;
    N.data[k] = (-du / L * 0.5 + 0.5) * 255; N.data[k + 1] = (-dv / L * 0.5 + 0.5) * 255; N.data[k + 2] = (1 / L * 0.5 + 0.5) * 255; N.data[k + 3] = 255;
  }
  xn.putImageData(N, 0, 0);
  return { map: tex(ca), normal: tex(cn, false) };
}
function scorchTexture() {
  const S = 256, m = S / 2, [c, x] = canvas(S), img = x.createImageData(S, S), ang = noise2(24), n1 = noise2(16);
  for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
    const dx = xx - m, dy = y - m, d = Math.hypot(dx, dy) / m, a = Math.atan2(dy, dx) / (Math.PI * 2) * 24;
    const edge = 0.62 + 0.3 * ang(a, 0.5);
    const streak = ang(a * 2.3, d * 3);
    let al = (1 - smooth(Math.min(1, Math.max(0, (d - edge * 0.25) / (edge * 0.8))))) * (0.62 + 0.38 * streak) * (0.8 + 0.2 * n1(xx / 12, y / 12));
    al = Math.min(1, al * 1.3);
    const k = (y * S + xx) * 4, t = Math.min(1, d / edge);
    img.data[k] = (0.03 + 0.07 * t) * 255; img.data[k + 1] = (0.027 + 0.06 * t) * 255; img.data[k + 2] = (0.025 + 0.05 * t) * 255; img.data[k + 3] = al * 255;
  }
  x.putImageData(img, 0, 0); return tex(c);
}
// Burnt paint: soot black with ash grey and rust brown patches. Tiles.
function charTexture() {
  const S = 256, [c, x] = canvas(S), img = x.createImageData(S, S), a = noise2(4), b = noise2(6), d = noise2(64);
  for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
    const u = xx / S, v = y / S, ash = a(u * 4, v * 4), rust = b(u * 6 + 3.7, v * 6 + 1.3), grain = d(u * 64, v * 64);
    // sRGB values: soot black, with large soft patches of grey ash and dull rust.
    let r = 34, g = 32, bl = 31;
    const ta = smooth(Math.min(1, Math.max(0, (ash - 0.55) * 3))), tr = smooth(Math.min(1, Math.max(0, (rust - 0.58) * 3)));
    r += 30 * ta + 38 * tr; g += 29 * ta + 16 * tr; bl += 27 * ta + 6 * tr;
    const k = (y * S + xx) * 4, gr = 0.9 + 0.2 * grain;
    img.data[k] = r * gr; img.data[k + 1] = g * gr; img.data[k + 2] = bl * gr; img.data[k + 3] = 255;
  }
  x.putImageData(img, 0, 0); return tex(c, true, true);
}
function flashTexture() {
  const [c, x] = canvas(128), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,220,160,0.8)'); g.addColorStop(0.6, 'rgba(255,140,50,0.25)'); g.addColorStop(1, 'rgba(255,100,30,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); return tex(c, false);
}

// ---------- Smoke and flames ----------
// Soft, rotating, growing point sprites sized in metres.
const PUFF_VS = `
attribute vec4 aColor; attribute float aSize; attribute float aRot;
uniform float uHalfH;
varying vec4 vC; varying float vR;
void main() {
  vC = aColor; vR = aRot;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * projectionMatrix[1][1] * uHalfH / max(0.1, -mv.z);
}`;
const PUFF_FS = `
uniform sampler2D map; uniform float uLight;
varying vec4 vC; varying float vR;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float c = cos(vR), s = sin(vR);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5;
  float a = texture2D(map, vec2(p.x, 1.0 - p.y)).a * vC.a; // canvas top is up on screen
  if (a < 0.003) discard;
  gl_FragColor = vec4(vC.rgb * uLight, a);
}`;
const WIND = new THREE.Vector3(0.45, 0, 0.25);
class Puffs {
  constructor(n, { map, additive = false, upright = false }) {
    this.n = n; this.i = 0; this.live = 0; this.upright = upright;
    this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 4); this.size = new Float32Array(n); this.rot = new Float32Array(n);
    this.vel = new Float32Array(n * 3); this.age = new Float32Array(n); this.life = new Float32Array(n);
    this.s0 = new Float32Array(n); this.s1 = new Float32Array(n); this.c0 = new Float32Array(n * 4); this.c1 = new Float32Array(n * 3);
    this.buoy = new Float32Array(n); this.drag = new Float32Array(n); this.spin = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aRot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({ uniforms: { map: { value: map }, uHalfH: { value: 400 }, uLight: { value: 1 } }, vertexShader: PUFF_VS, fragmentShader: PUFF_FS, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = additive ? 14 : 12; this.points.name = '__fx'; this.points.userData.noAO = true;
  }
  // o: life, s0, s1 (start and end size, m), c0 [r,g,b,a], c1 [r,g,b], buoy (m/s² up), drag
  emit(p, v, o) {
    const i = this.i; this.i = (this.i + 1) % this.n;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.age[i] = 0; this.life[i] = o.life; this.s0[i] = o.s0; this.s1[i] = o.s1;
    for (let j = 0; j < 4; j++) this.c0[i * 4 + j] = o.c0[j];
    for (let j = 0; j < 3; j++) this.c1[i * 3 + j] = (o.c1 || o.c0)[j];
    this.buoy[i] = o.buoy ?? 0.6; this.drag[i] = o.drag ?? 0.8; this.rot[i] = this.upright ? rand(-0.3, 0.3) : rand(0, 6.28); this.spin[i] = this.upright ? 0 : rand(-0.6, 0.6);
    this.live = this.n;
  }
  update(dt) {
    if (!this.live) return false;
    let any = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) { if (this.col[i * 4 + 3]) { this.col[i * 4 + 3] = 0; this.size[i] = 0; } continue; }
      any++;
      const t = (this.age[i] += dt) / this.life[i];
      const k = Math.exp(-dt * this.drag[i]), wk = 1 - Math.exp(-dt * 0.5);
      this.vel[i * 3 + 1] += this.buoy[i] * dt;
      for (let j = 0; j < 3; j++) { const w = WIND.getComponent(j); this.vel[i * 3 + j] = this.vel[i * 3 + j] * k + (j === 1 ? 0 : (w - this.vel[i * 3 + j]) * wk); this.pos[i * 3 + j] += this.vel[i * 3 + j] * dt; }
      const tt = Math.min(1, t);
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * (1 - (1 - tt) * (1 - tt));
      this.rot[i] += this.spin[i] * dt;
      for (let j = 0; j < 3; j++) this.col[i * 4 + j] = this.c0[i * 4 + j] + (this.c1[i * 3 + j] - this.c0[i * 4 + j]) * tt;
      this.col[i * 4 + 3] = this.c0[i * 4 + 3] * Math.min(1, tt / 0.12) * (1 - smooth(Math.max(0, (tt - 0.5) / 0.5)));
    }
    const g = this.points.geometry.attributes;
    g.position.needsUpdate = g.aColor.needsUpdate = g.aSize.needsUpdate = g.aRot.needsUpdate = true;
    if (!any) this.live = 0;
    return any > 0;
  }
  clear() { this.age.fill(0); this.life.fill(0); this.col.fill(0); this.size.fill(0); this.live = 0; const g = this.points.geometry.attributes; g.aColor.needsUpdate = g.aSize.needsUpdate = true; }
}

// ---------- Falling pieces: glass shards and chips of wall or metal ----------
// Each piece flies, tumbles, bounces on the floor under where it will land and then lies there.
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _v2 = new THREE.Vector2();
const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
class Debris {
  constructor(geo, mat, n, { flat = false } = {}) {
    this.n = n; this.flat = flat; this.next = 0; this.used = 0; this.moving = 0;
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.name = '__debris'; this.mesh.userData.noAO = true;
    this.mesh.castShadow = false; this.mesh.receiveShadow = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const white = new THREE.Color(1, 1, 1); for (let i = 0; i < n; i++) this.mesh.setColorAt(i, white);
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3); this.sc = new Float32Array(n * 3); this.floor = new Float32Array(n); this.half = new Float32Array(n);
    this.q = Array.from({ length: n }, () => new THREE.Quaternion()); this.w = Array.from({ length: n }, () => new THREE.Vector3());
    this.state = new Uint8Array(n); // 0 free, 1 flying, 2 resting
  }
  spawn(p, v, scale, floor, color, half) {
    const i = this.next; this.next = (this.next + 1) % this.n;
    if (this.state[i] === 1) this.moving--;
    this.used = Math.max(this.used, i + 1); this.mesh.count = this.used;
    this.p[i * 3] = p.x; this.p[i * 3 + 1] = p.y; this.p[i * 3 + 2] = p.z;
    this.v[i * 3] = v.x; this.v[i * 3 + 1] = v.y; this.v[i * 3 + 2] = v.z;
    this.sc[i * 3] = scale.x; this.sc[i * 3 + 1] = scale.y; this.sc[i * 3 + 2] = scale.z;
    this.floor[i] = floor; this.half[i] = half;
    this.q[i].setFromEuler(new THREE.Euler(rand(0, 6.28), rand(0, 6.28), rand(0, 6.28)));
    this.w[i].set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(4, 16));
    this.state[i] = 1; this.moving++;
    if (color) { this.mesh.setColorAt(i, color); this.mesh.instanceColor.needsUpdate = true; }
    this.write(i);
  }
  write(i) {
    _m4.compose(_v.set(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]), this.q[i], _s.set(this.sc[i * 3], this.sc[i * 3 + 1], this.sc[i * 3 + 2]));
    this.mesh.setMatrixAt(i, _m4);
  }
  update(dt) {
    if (!this.moving) return false;
    for (let i = 0; i < this.used; i++) {
      if (this.state[i] !== 1) continue;
      const k = i * 3;
      this.v[k + 1] -= 9.81 * dt;
      const air = Math.exp(-dt * 0.4); this.v[k] *= air; this.v[k + 2] *= air;
      for (let j = 0; j < 3; j++) this.p[k + j] += this.v[k + j] * dt;
      const w = this.w[i], a = w.length();
      if (a > 1e-4) { _q.setFromAxisAngle(_v.copy(w).divideScalar(a), a * dt); this.q[i].premultiply(_q); }
      const top = this.floor[i] + this.half[i];
      if (this.p[k + 1] <= top) {
        this.p[k + 1] = top;
        if (this.v[k + 1] < -1.1) { this.v[k + 1] *= -0.28; this.v[k] *= 0.5; this.v[k + 2] *= 0.5; w.multiplyScalar(0.45); }
        else {
          this.state[i] = 2; this.moving--;
          if (this.flat) this.q[i].setFromAxisAngle(UP, rand(0, 6.28)).multiply(FLAT).multiply(_q2.setFromAxisAngle(new THREE.Vector3(0, 0, 1), rand(0, 6.28)));
        }
      }
      this.write(i);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    return true;
  }
  clear() { this.state.fill(0); this.used = 0; this.next = 0; this.moving = 0; this.mesh.count = 0; }
}

// ---------- Pieces of a broken figure ----------
// Each piece is a patch of the figure's own surface (its own material and texture), thrown out, tumbling, and
// coming to rest on the floor, touching it at its lowest actual vertex.
class Pieces {
  constructor(root) { this.root = root; this.items = []; this.moving = 0; }
  add(mesh, v, w, floor) {
    const P = mesh.geometry.attributes.position, step = Math.max(1, Math.ceil(P.count / 160)), pts = [];
    for (let i = 0; i < P.count; i += step) pts.push(P.getX(i), P.getY(i), P.getZ(i));
    this.items.push({ mesh, v, w, floor, pts, rest: false, t: 0 });
    this.root.add(mesh); this.moving++;
  }
  lowest(it) {
    const q = it.mesh.quaternion, p = it.pts, v = _v; let lo = Infinity;
    for (let i = 0; i < p.length; i += 3) { v.set(p[i], p[i + 1], p[i + 2]).applyQuaternion(q); if (v.y < lo) lo = v.y; }
    return lo;
  }
  update(dt) {
    if (!this.moving) return false;
    for (const it of this.items) {
      if (it.rest) continue;
      const m = it.mesh, v = it.v, w = it.w;
      it.t += dt;
      v.y -= 9.81 * dt; const air = Math.exp(-dt * 0.3); v.x *= air; v.z *= air;
      m.position.addScaledVector(v, dt);
      const a = w.length(); if (a > 1e-4) m.quaternion.premultiply(_q.setFromAxisAngle(_s.copy(w).divideScalar(a), a * dt));
      const low = m.position.y + this.lowest(it);
      if (low <= it.floor) {
        m.position.y += it.floor - low;
        if (v.y < -1.3) { v.y *= -0.3; v.x *= 0.6; v.z *= 0.6; w.multiplyScalar(0.55); }
        else { v.y = 0; v.x *= 0.8; v.z *= 0.8; w.multiplyScalar(0.75); if (Math.hypot(v.x, v.z) < 0.25 && w.length() < 1.2) { it.rest = true; this.moving--; } }
      }
      if (!it.rest && it.t > 8) { it.rest = true; this.moving--; }
    }
    return true;
  }
  clear() { for (const it of this.items) { it.mesh.parent?.remove(it.mesh); it.mesh.geometry.dispose(); } this.items = []; this.moving = 0; }
}

// ---------- 2D polygon helpers for cutting holes in glass ----------
// A point carries barycentric weights (b) back to the source triangle, so every attribute interpolates exactly.
function clipHalf(poly, ax, ay, bx, by, keepLeft) {
  const out = [], side = (p) => { const c = (bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax); return keepLeft ? c : -c; };
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], dp = side(p), dq = side(q);
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) {
      const t = dp / (dp - dq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, b: [p.b[0] + (q.b[0] - p.b[0]) * t, p.b[1] + (q.b[1] - p.b[1]) * t, p.b[2] + (q.b[2] - p.b[2]) * t] });
    }
  }
  return out;
}
const polyArea = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; } return a / 2; };
function hull(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return lo.slice(0, -1).concat(hi.slice(0, -1)); // counter-clockwise
}
// Triangle minus a convex hole: the pieces outside each hole edge, inside the edges before it. Null if untouched.
function subtract(tri, H) {
  let inter = tri;
  for (let j = 0; j < H.length && inter.length >= 3; j++) { const a = H[j], b = H[(j + 1) % H.length]; inter = clipHalf(inter, a[0], a[1], b[0], b[1], true); }
  const A = Math.abs(polyArea(tri));
  if (inter.length < 3 || Math.abs(polyArea(inter)) < A * 1e-4) return null;
  const pieces = [];
  for (let i = 0; i < H.length; i++) {
    let p = tri;
    for (let j = 0; j < i && p.length >= 3; j++) { const a = H[j], b = H[(j + 1) % H.length]; p = clipHalf(p, a[0], a[1], b[0], b[1], true); }
    if (p.length < 3) continue;
    const a = H[i], b = H[(i + 1) % H.length];
    p = clipHalf(p, a[0], a[1], b[0], b[1], false);
    if (p.length >= 3 && Math.abs(polyArea(p)) > A * 1e-5) pieces.push(p);
  }
  return pieces;
}

// ---------- Damage ----------
export class Damage extends EventTarget {
  constructor(viewer, combat, sound) {
    super();
    this.v = viewer; this.combat = combat; this.sound = sound;
    let saved = null; try { const raw = lsGet(KEY); saved = raw === null ? null : JSON.parse(raw); } catch (e) { /* storage unavailable */ }
    this.enabled = !!saved?.on;
    this.marks = { add: [], remove: [] };
    this.root = new THREE.Group(); this.root.name = '__damage'; viewer.scene.add(this.root);
    const crater = craterMaps();
    this.T = { smoke: puffTexture(false), fire: puffTexture(true), crater: crater.map, craterN: crater.normal, scorch: scorchTexture(), char: charTexture(), flash: flashTexture() };
    const D = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    this.M = {
      crater: new THREE.MeshStandardMaterial({ ...D, map: this.T.crater, normalMap: this.T.craterN, normalScale: new THREE.Vector2(1.6, 1.6), roughness: 0.95, metalness: 0 }),
      scorch: new THREE.MeshStandardMaterial({ ...D, map: this.T.scorch, roughness: 1, metalness: 0 }),
      char: new THREE.MeshStandardMaterial({ name: 'Burnt out', map: this.T.char, roughness: 0.85, metalness: 0.25 }),
      hidden: new THREE.MeshBasicMaterial({ visible: false }),
      shard: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 2 }),
      chunk: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.05 }),
    };
    for (const k of ['char', 'hidden']) this.M[k].userData.noEdit = true;
    this.smoke = new Puffs(900, { map: this.T.smoke });
    this.fire = new Puffs(900, { map: this.T.fire, additive: true, upright: true });
    const shardGeo = new THREE.BufferGeometry();
    shardGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.62, 0, -0.5, -0.38, 0, 0.56, -0.3, 0], 3));
    shardGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    const chunkGeo = new THREE.IcosahedronGeometry(0.5, 0); chunkGeo.computeVertexNormals();
    this.shards = new Debris(shardGeo, this.M.shard, 1400, { flat: true });
    this.chunks = new Debris(chunkGeo, this.M.chunk, 900);
    this.root.add(this.smoke.points, this.fire.points, this.shards.mesh, this.chunks.mesh);
    this.pieces = new Pieces(this.root);
    // Compile every material up front with zero-area stand-ins, so the first explosion does not stall.
    const warm = new THREE.BufferGeometry();
    warm.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    warm.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
    warm.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    for (const m of [this.M.crater, this.M.scorch, this.M.char]) { const o = new THREE.Mesh(warm, m); o.frustumCulled = false; o.name = '__fx'; o.userData.noAO = true; this.root.add(o); }
    this.rc = new THREE.Raycaster();
    this.reset();
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
    viewer.addEventListener('model', () => this.onModel());
  }

  reset() {
    this.cars = []; this.carOf = new WeakMap(); this.patchOf = new WeakMap();
    this.figures = []; this.figOf = new WeakMap(); this.maxFig = 0;
    for (const m of this.pmats?.values() || []) m.dispose();
    this.pmats = new Map();
    this.edits = new Map(); this.inst = new Map();
    this.clusters = []; this.decals = []; this.follow = []; this.pending = []; this.flashes = [];
    this.count = 0; this.maxId = 0;
  }
  setEnabled(on) {
    this.enabled = on;
    lsSet(KEY, JSON.stringify({ on }));
    if (!on && this.count) this.repair();
    this.changed();
  }
  changed() {
    if (this.changeT) return;
    this.changeT = setTimeout(() => { this.changeT = null; this.dispatchEvent(new Event('change')); }, 200);
  }
  bump() { this.count++; this.changed(); }

  // ---------- Model ----------
  onModel() {
    if (this.model && this.model === this.v.model) this.repair(true); // same model rescaled: start from intact
    else this.forget();
    this.model = this.v.model;
    this.cars = []; this.carOf = new WeakMap(); this.patchOf = new WeakMap(); this.maxId = 0;
    this.figures = []; this.figOf = new WeakMap(); this.maxFig = 0;
    const groups = new Map(), figs = new Map();
    this.model?.traverse((o) => {
      const id = o.userData.dmgCarRoot; if (id) { if (!groups.has(id)) groups.set(id, []); groups.get(id).push(o); }
      const f = o.userData.dmgFigRoot; if (f) { if (!figs.has(f)) figs.set(f, []); figs.get(f).push(o); }
    });
    for (const [id, nodes] of groups) this.addCar(nodes, id);
    for (const [id, nodes] of figs) this.addFigure(nodes, id, nodes[0].userData.dmgFigKind || 'figure');
    this.changed();
  }
  // The previous model is gone: drop effects and state without restoring anything.
  forget() {
    for (const c of this.cars) c.snd?.stop();
    for (const ed of this.edits.values()) { ed.orig.disposeBoundsTree?.(); ed.orig.dispose(); }
    this.clearEffects();
    this.reset();
  }
  addCar(nodes, id) {
    const meshes = []; nodes.forEach((n) => n.traverse((o) => { if (o.isMesh) meshes.push(o); }));
    if (!meshes.length) return null;
    const ob = obbOf(meshes); if (!ob) return null;
    const max = THREE.MathUtils.clamp(12 + ob.ex * 2 * 2.6, 18, 46);
    const car = { id, nodes, meshes, ob, max, health: max, state: 'ok', T: new THREE.Matrix4(), body: null, hit: new THREE.Vector3(), hitN: 0, t: 0, acc: { s: 0, f: 0 },
      still: meshes.some((m) => m.isInstancedMesh || m.isSkinnedMesh), manual: nodes.some((n) => n.userData.dmgManual), name: nodes[0].name || 'Vehicle' };
    for (const m of meshes) this.carOf.set(m, car);
    this.cars.push(car);
    this.maxId = Math.max(this.maxId, id);
    return car;
  }
  centerOf(car) { const o = car.ob; return new THREE.Vector3(o.c.x, (o.y0 + o.y1) / 2, o.c.z).applyMatrix4(car.T); }
  // People and animals: a few hits make them wobble, then they break apart. Bigger figures take more.
  addFigure(nodes, id, kind) {
    const meshes = []; nodes.forEach((n) => n.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) meshes.push(o); }));
    if (!meshes.length) return null;
    const box = new THREE.Box3(); nodes.forEach((n) => box.expandByObject(n));
    const size = box.getSize(new THREE.Vector3()), h = size.y, long = Math.max(size.x, size.z);
    const max = Math.round(THREE.MathUtils.clamp(2 + Math.max(h, long) * 2.2, 2, 9));
    const fig = { id, kind, nodes, meshes, box, base: box.min.y, c: box.getCenter(new THREE.Vector3()), h, max, health: max, state: 'ok', T: new THREE.Matrix4(), saved: null, wob: null,
      manual: nodes.some((n) => n.userData.dmgManual), name: nodes[0].name || (kind === 'animal' ? 'Animal' : 'Figure') };
    for (const m of meshes) this.figOf.set(m, fig);
    this.figures.push(fig);
    this.maxFig = Math.max(this.maxFig, id);
    return fig;
  }

  // ---------- Picking vehicles and figures by hand ----------
  toggleVehicle(hit) { return this.togglePick(hit, 'car'); }
  togglePick(hit, kind = 'car') {
    const what = kind === 'car' ? 'vehicle' : 'person or animal';
    if (!hit || !this.model) return { msg: `Click on a ${what} in the model.` };
    let o = hit.object; const pr = this.patchOf.get(o); if (pr) o = pr.mesh;
    if (o === this.v.groundMesh) return { msg: `That is the ground. Click on a ${what}.` };
    this.marks.figures ||= [];
    const car = this.carOf.get(o), fig = this.figOf.get(o);
    const undo = (item, list, label) => {
      if (this.count) this.repair();
      if (item.ob) this.untag(item); else this.untagFig(item);
      for (const n of item.nodes) {
        const p = n.userData.rawPath; if (p == null) continue;
        const i = list.indexOf(p);
        if (i >= 0) list.splice(i, 1); else if (!this.marks.remove.includes(p)) this.marks.remove.push(p);
      }
      this.changed();
      return { msg: `${item.name} is no longer ${label}.`, changed: true };
    };
    if (kind === 'car' && car) return undo(car, this.marks.add, 'a breakable vehicle');
    if (kind !== 'car' && fig) return undo(fig, this.marks.figures, 'breakable');
    if (kind === 'car' && fig) return { msg: `${fig.name} is a breakable figure. Use Pick a figure to undo it.` };
    if (kind !== 'car' && car) return { msg: `${car.name} is a breakable vehicle. Use Pick a vehicle to undo it.` };
    if (o.userData.rawPath == null) return { msg: `That part was combined with others when the model loaded, so it can’t be picked on its own. Put “${kind === 'car' ? 'car' : 'person'}” in the object’s name before exporting.` };
    const ok = (n, k) => fits(dims(new THREE.Box3().setFromObject(n)), k);
    // The largest group around the clicked part that is still the right size: the whole vehicle or figure.
    const climb = kind === 'car' ? 'car' : 'person';
    let best = ok(o, kind === 'car' ? 'car' : 'figure') ? o : null;
    // Stop at a group named in the plural ("People", "Cars") or one that already holds another vehicle or figure.
    const holdsOther = (p) => { let found = false; p.traverse((x) => { if (found || !x.isMesh) return; const c = this.carOf.get(x) || this.figOf.get(x); if (c) { let q = x; while (q && q !== best) q = q.parent; if (!q) found = true; } }); return found; };
    for (let p = o.parent; p && p !== this.model && p.userData.rawPath != null && p.parent; p = p.parent) {
      if (PLURAL.test(words(p.name)) || holdsOther(p)) break;
      if (ok(p, climb)) best = p;
    }
    if (!best) return { msg: kind === 'car' ? 'That is too big to be a vehicle. Vehicles are up to 13 m long, 3.8 m wide and 4.8 m tall.' : 'That is too big for a person or animal (up to 6 m long and 4 m tall).' };
    if (this.count) this.repair();
    const inside = new Set(); best.traverse((x) => { const c = this.carOf.get(x) || this.figOf.get(x); if (c) inside.add(c); });
    for (const c of inside) { if (c.ob) this.untag(c); else this.untagFig(c); }
    const p = best.userData.rawPath, list = kind === 'car' ? this.marks.add : this.marks.figures;
    let item;
    if (kind === 'car') {
      const id = ++this.maxId;
      best.userData.dmgCarRoot = id; best.userData.dmgManual = true;
      best.traverse((x) => { if (x.isMesh) x.userData.dmgCar = id; });
      item = this.addCar([best], id);
    } else {
      const id = ++this.maxFig;
      best.userData.dmgFigRoot = id; best.userData.dmgFigKind = 'figure'; best.userData.dmgManual = true;
      best.traverse((x) => { if (x.isMesh) x.userData.dmgFig = id; });
      item = this.addFigure([best], id, 'figure');
    }
    this.marks.remove = this.marks.remove.filter((r) => r !== p && !r.startsWith(p + '.'));
    if (!list.includes(p)) list.push(p);
    if (item?.ob) this.outline(item); else if (item) this.outlineBox(item.box);
    this.changed();
    return { msg: kind === 'car' ? `${item?.name || 'Object'} is now a breakable vehicle. Shoot it in walk mode with Damage on.` : `${item?.name || 'Object'} is now breakable. Shoot it in walk mode with Damage on.`, changed: true };
  }
  untagFig(fig) {
    for (const n of fig.nodes) { delete n.userData.dmgFigRoot; delete n.userData.dmgFigKind; delete n.userData.dmgManual; n.traverse((x) => { if (x.isMesh) { delete x.userData.dmgFig; this.figOf.delete(x); } }); }
    this.figures = this.figures.filter((f) => f !== fig);
  }
  untag(car) {
    for (const n of car.nodes) { delete n.userData.dmgCarRoot; delete n.userData.dmgManual; n.traverse((x) => { if (x.isMesh) { delete x.userData.dmgCar; this.carOf.delete(x); } }); }
    this.cars = this.cars.filter((c) => c !== car);
  }
  outlineBox(b) {
    const sz = b.getSize(new THREE.Vector3()), g = new THREE.BoxGeometry(sz.x + 0.08, sz.y + 0.08, sz.z + 0.08);
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x5ec8ff, transparent: true, depthTest: false }));
    g.dispose(); b.getCenter(box.position); box.renderOrder = 20; box.name = '__fx'; box.userData.noAO = true;
    this.root.add(box); this.flashes.push({ box, t: 0, life: 1.8 }); this.v.requestRender();
  }
  // A brief light-blue box around a vehicle just picked.
  outline(car) {
    if (!car) return;
    const o = car.ob, g = new THREE.BoxGeometry(o.ex * 2 + 0.1, o.y1 - o.y0 + 0.1, o.ez * 2 + 0.1);
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x5ec8ff, transparent: true, depthTest: false }));
    g.dispose();
    box.position.set(o.c.x, (o.y0 + o.y1) / 2, o.c.z); box.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(o.u, UP, o.w));
    box.renderOrder = 20; box.name = '__fx'; box.userData.noAO = true;
    this.root.add(box); this.flashes.push({ box, t: 0, life: 1.8 });
    this.v.requestRender();
  }

  // ---------- Hits ----------
  // Called by the blaster for every surface a round reaches. Returns what happened, for sounds and marks.
  hit(e, dir) {
    if (!this.enabled || !this.model) return null;
    const pr = this.patchOf.get(e.object), host = pr ? pr.mesh : e.object;
    if (e.object === this.v.groundMesh) return null;
    const car = this.carOf.get(host), fig = this.figOf.get(host);
    if (fig) return { figure: true, blew: this.figureHit(fig, e, dir) };
    const r = { car: !!car };
    if (e.glass) Object.assign(r, this.glassHit(e, dir, host, pr, car) || {});
    else if (!car) this.wallHit(e, dir);
    if (car) this.carHit(car, e, dir);
    return r;
  }

  // ---------- Editable geometry ----------
  // The first time a mesh is damaged it gets its own copy of its geometry (others may share the original), with a
  // BVH that keeps the triangle order, so hits keep pointing at the right triangles while it changes.
  editable(mesh) {
    let ed = this.edits.get(mesh);
    if (ed) return ed;
    const orig = mesh.geometry;
    if (!orig?.attributes?.position || mesh.isInstancedMesh || mesh.isSkinnedMesh) return null;
    const geo = orig.clone();
    if (!geo.index) { const n = geo.attributes.position.count, I = new (n > 65535 ? Uint32Array : Uint16Array)(n); for (let i = 0; i < n; i++) I[i] = i; geo.setIndex(new THREE.BufferAttribute(I, 1)); }
    try { geo.computeBoundsTree({ indirect: true }); } catch (err) { geo.dispose(); return null; }
    ed = { mesh, orig, geo, index0: geo.index.array.slice(), label: null, info: new Map(), hits: new Map(), cracks: new Map(), patch: null, patchTris: [], pos0: null };
    mesh.geometry = geo;
    this.edits.set(mesh, ed);
    return ed;
  }
  // Glass panes: triangles joined by shared corners (welded by position) within one material group.
  labels(ed) {
    if (ed.label) return ed.label;
    const g = ed.geo, P = g.attributes.position, I = ed.index0, nT = I.length / 3;
    if (!g.boundingBox) g.computeBoundingBox();
    const q = Math.max(1e-9, g.boundingBox.getSize(_v).length() * 1e-6);
    const grp = new Int32Array(nT);
    for (const gr of g.groups) for (let t = Math.floor(gr.start / 3); t < Math.min(nT, Math.floor((gr.start + gr.count) / 3)); t++) grp[t] = gr.materialIndex ?? 0;
    const keys = new Map(), corner = new Int32Array(nT * 3);
    for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
      const i = I[t * 3 + k];
      const key = grp[t] + '|' + Math.round(P.getX(i) / q) + ',' + Math.round(P.getY(i) / q) + ',' + Math.round(P.getZ(i) / q);
      let id = keys.get(key); if (id === undefined) { id = keys.size; keys.set(key, id); }
      corner[t * 3 + k] = id;
    }
    const par = new Int32Array(keys.size); for (let i = 0; i < par.length; i++) par[i] = i;
    const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    for (let t = 0; t < nT; t++) { const a = find(corner[t * 3]), b = find(corner[t * 3 + 1]), c = find(corner[t * 3 + 2]); if (b !== a) par[b] = a; const c2 = find(c); if (c2 !== a) par[c2] = a; }
    const label = new Int32Array(nT), remap = new Map();
    for (let t = 0; t < nT; t++) { const r = find(corner[t * 3]); let l = remap.get(r); if (l === undefined) { l = remap.size; remap.set(r, l); } label[t] = l; }
    // Triangle lists per pane (compressed rows).
    const cnt = new Int32Array(remap.size + 1); for (let t = 0; t < nT; t++) cnt[label[t] + 1]++;
    for (let i = 1; i < cnt.length; i++) cnt[i] += cnt[i - 1];
    const list = new Int32Array(nT), fill = cnt.slice(); for (let t = 0; t < nT; t++) list[fill[label[t]]++] = t;
    ed.label = label; ed.start = cnt; ed.list = list;
    return label;
  }
  trisOf(ed, l) { return ed.list.subarray(ed.start[l], ed.start[l + 1]); }
  // World size of a pane. "Big" (storefronts, curtain walls) gets holes instead of breaking all at once.
  paneInfo(ed, l) {
    let c = ed.info.get(l); if (c) return c;
    const mw = ed.mesh.matrixWorld, P = ed.geo.attributes.position, I = ed.index0, box = new THREE.Box3(), a = new THREE.Vector3(), b = new THREE.Vector3(), cc = new THREE.Vector3();
    let area = 0;
    for (const t of this.trisOf(ed, l)) {
      a.fromBufferAttribute(P, I[t * 3]).applyMatrix4(mw); b.fromBufferAttribute(P, I[t * 3 + 1]).applyMatrix4(mw); cc.fromBufferAttribute(P, I[t * 3 + 2]).applyMatrix4(mw);
      box.expandByPoint(a); box.expandByPoint(b); box.expandByPoint(cc);
      area += b.clone().sub(a).cross(cc.clone().sub(a)).length() / 2;
    }
    const d = box.getSize(new THREE.Vector3()).toArray().sort((x, y) => y - x);
    c = { box, area, thick: d[2] > 0.004, big: d[0] > 4.2 || d[1] > 3.2, side: Math.max(d[0] * d[1], 0.01) };
    ed.info.set(l, c);
    return c;
  }

  // ---------- Glass ----------
  glassHit(e, dir, host, pr, car, force = false) {
    if (host.isInstancedMesh) return this.instanceHit(e, dir, host, car, force);
    const ed = this.editable(host); if (!ed) return null;
    let l;
    if (pr) { const pt = ed.patchTris[e.faceIndex]; if (!pt) return null; l = pt.label; }
    else { if (e.faceIndex == null) return null; this.labels(ed); l = ed.label[e.faceIndex]; }
    if (l == null) return null;
    const info = this.paneInfo(ed, l);
    if (info.big && !car) {
      const cracks = ed.cracks.get(l) || [];
      if (!force && !cracks.some((p) => p.distanceTo(e.point) < 1.1)) { cracks.push(e.point.clone()); ed.cracks.set(l, cracks); return null; }
      const R = force ? rand(1.3, 1.7) : rand(0.55, 0.85);
      if (!this.cutHole(ed, l, e.point, e.normal, R)) return { broke: true, gone: true };
      ed.cracks.set(l, cracks.filter((p) => p.distanceTo(e.point) > R + 0.25));
      this.combat.dropMarks((m) => m.userData.obj && (m.userData.obj === host || m.userData.obj === ed.patch) && m.userData.at?.distanceTo(e.point) < R + 0.15);
      this.shardsDisc(e.point, e.normal, R, dir, e.material, force ? 0.6 : 1);
      this.bump();
      return { broke: true, big: Math.min(1, R) };
    }
    const n = (ed.hits.get(l) || 0) + 1; ed.hits.set(l, n);
    if (!force && !car && n < 2) return null; // the first round cracks it, the second breaks it
    if (!this.breakPane(ed, l, e, dir, force)) return { broke: true, gone: true };
    return { broke: true, big: Math.min(1, info.side / 3) };
  }
  breakPane(ed, l, e, dir, blast) {
    const I = ed.geo.index.array, P = ed.geo.attributes.position, mw = ed.mesh.matrixWorld, samples = [];
    let total = 0;
    for (const t of this.trisOf(ed, l)) {
      const i0 = I[t * 3], i1 = I[t * 3 + 1], i2 = I[t * 3 + 2];
      if (i0 === i1 && i1 === i2) continue;
      const a = new THREE.Vector3().fromBufferAttribute(P, i0).applyMatrix4(mw), b = new THREE.Vector3().fromBufferAttribute(P, i1).applyMatrix4(mw), c = new THREE.Vector3().fromBufferAttribute(P, i2).applyMatrix4(mw);
      const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
      if (area > 1e-7) { samples.push([a, b, c, area]); total += area; }
      I[t * 3 + 1] = I[t * 3 + 2] = i0; // collapse the triangle: it no longer draws or stops anything
    }
    const hadPatch = ed.patchTris.some((p) => p.label === l);
    if (hadPatch) { ed.patchTris = ed.patchTris.filter((p) => p.label !== l); this.rebuildPatch(ed); }
    if (!samples.length && !hadPatch) return false;
    ed.geo.index.needsUpdate = true; ed.geo.boundsTree.refit();
    const info = this.paneInfo(ed, l);
    this.combat.dropMarks((m) => m.userData.obj && (m.userData.obj === ed.mesh || m.userData.obj === ed.patch) && info.box.clone().expandByScalar(0.08).containsPoint(m.userData.at));
    // Shards from all over the pane, carried on in the direction of the round (or away from a blast).
    const side = total / (info.thick ? 2 : 1), n = Math.round(THREE.MathUtils.clamp(16 + side * 30, 16, 150)), col = this.glassTint(e.material);
    const p = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 0; i < n && samples.length; i++) {
      let r = Math.random() * total, s = samples[0];
      for (const x of samples) { r -= x[3]; if (r <= 0) { s = x; break; } }
      let u = Math.random(), w = Math.random(); if (u + w > 1) { u = 1 - u; w = 1 - w; }
      p.copy(s[0]).addScaledVector(s[1].clone().sub(s[0]), u).addScaledVector(s[2].clone().sub(s[0]), w);
      v.copy(dir).multiplyScalar(blast ? rand(2, 6) : rand(0.4, 2.6)).add(_v.set(rand(-0.7, 0.7), rand(-0.4, 0.9), rand(-0.7, 0.7)));
      if (!blast && Math.random() < 0.35) v.multiplyScalar(-0.4); // some fall back towards the shooter
      this.shard(p, v, col);
    }
    this.combat.sparks.emit(e.point, dir, 18, { speed: 2.6, spread: 0.9, color: [1.6, 1.8, 2, 1], life: 0.5 });
    this.bump();
    return true;
  }
  glassTint(m) { const c = (m?.color || new THREE.Color(1, 1, 1)).clone().lerp(new THREE.Color(0.86, 0.94, 0.97), 0.6); return c; }
  shard(p, v, col, floor = null) {
    const sz = rand(0.025, 0.1);
    this.shards.spawn(p, v, _s.set(sz * rand(0.6, 1.4), sz * rand(0.6, 1.4), 1), floor ?? this.floorUnder(p.x + v.x * 0.45, p.y, p.z + v.z * 0.45), col, 0.003);
  }
  shardsDisc(c, n, R, dir, m, k = 1) {
    const u = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0)).normalize(), w = new THREE.Vector3().crossVectors(n, u);
    const col = this.glassTint(m), count = Math.round(THREE.MathUtils.clamp(24 + R * R * 70, 24, 120) * k), p = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const a = rand(0, 6.28), r = R * Math.sqrt(Math.random()) * 0.95;
      p.copy(c).addScaledVector(u, Math.cos(a) * r).addScaledVector(w, Math.sin(a) * r);
      v.copy(dir).multiplyScalar(rand(0.5, 2.8)).add(_v.set(rand(-0.6, 0.6), rand(-0.3, 0.8), rand(-0.6, 0.6)));
      this.shard(p, v, col);
    }
    this.combat.sparks.emit(c, dir, 16, { speed: 2.4, spread: 0.9, color: [1.6, 1.8, 2, 1], life: 0.5 });
  }
  floorUnder(x, y, z) {
    const h = this.v.rayHit(new THREE.Vector3(x, y + 0.02, z), DOWN, 120, { skipGlass: true });
    return h ? h.point.y : (this.v.bounds?.min.y ?? 0);
  }
  // Glass drawn as instances (one geometry repeated): the hit instance shrinks to nothing.
  instanceHit(e, dir, mesh, car, force) {
    if (e.instanceId == null) return null;
    let map = this.inst.get(mesh); if (!map) this.inst.set(mesh, map = new Map());
    const rec = map.get(e.instanceId) || { n: 0 }; map.set(e.instanceId, rec);
    if (rec.m) return { broke: true, gone: true };
    rec.n++;
    if (!force && !car && rec.n < 2) return null;
    rec.m = new THREE.Matrix4(); mesh.getMatrixAt(e.instanceId, rec.m);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox.clone().applyMatrix4(rec.m).applyMatrix4(mesh.matrixWorld);
    mesh.setMatrixAt(e.instanceId, new THREE.Matrix4().makeScale(0, 0, 0)); mesh.instanceMatrix.needsUpdate = true;
    const d = box.getSize(new THREE.Vector3()), side = Math.max(d.x * d.y, d.y * d.z, d.x * d.z), col = this.glassTint(e.material);
    for (let i = 0; i < THREE.MathUtils.clamp(16 + side * 30, 16, 120); i++) {
      const p = new THREE.Vector3(rand(box.min.x, box.max.x), rand(box.min.y, box.max.y), rand(box.min.z, box.max.z));
      this.shard(p, dir.clone().multiplyScalar(rand(0.4, 2.6)).add(_v.set(rand(-0.7, 0.7), rand(-0.4, 0.9), rand(-0.7, 0.7))), col);
    }
    this.combat.dropMarks((m) => m.userData.obj === mesh && box.clone().expandByScalar(0.08).containsPoint(m.userData.at));
    this.bump();
    return { broke: true, big: Math.min(1, side / 3) };
  }
  // Cut a ragged hole of radius R (m) around a point of a big pane: every face of that pane parallel to the hit
  // loses the hole (both sides of thick glass). Cut triangles collapse; what is left of them goes in a patch mesh.
  cutHole(ed, l, pointW, normalW, R) {
    const mesh = ed.mesh, inv = mesh.matrixWorld.clone().invert(), sc = mesh.matrixWorld.getMaxScaleOnAxis() || 1;
    const P0 = pointW.clone().applyMatrix4(inv), n = normalW.clone().transformDirection(inv), Rl = R / sc;
    const u = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0)).normalize(), w = new THREE.Vector3().crossVectors(n, u);
    const raw = []; for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2 + rand(-0.2, 0.2), r = Rl * rand(0.7, 1.12); raw.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const H = hull(raw);
    const thick = 0.3 / sc, names = this.attrNames(ed), G = ed.geo, Pp = G.attributes.position, I = G.index.array;
    const add = [], src = [];
    // Source triangles: the pane's own (not yet collapsed) and earlier patch pieces of the same pane.
    for (const t of this.trisOf(ed, l)) {
      const i0 = I[t * 3], i1 = I[t * 3 + 1], i2 = I[t * 3 + 2];
      if (i0 === i1 && i1 === i2) continue;
      src.push({ t, p: [i0, i1, i2].map((i) => new THREE.Vector3().fromBufferAttribute(Pp, i)), a: Object.fromEntries(names.map((nm) => [nm, [i0, i1, i2].map((i) => this.readAttr(G.attributes[nm], i))])) });
    }
    ed.patchTris.forEach((pt, k) => { if (pt.label === l) src.push({ k, p: pt.p, a: pt.a }); });
    let cut = 0;
    const drop = new Set();
    for (const s of src) {
      const nt = s.p[1].clone().sub(s.p[0]).cross(s.p[2].clone().sub(s.p[0]));
      const L = nt.length(); if (L < 1e-12) continue; nt.divideScalar(L);
      if (Math.abs(nt.dot(n)) < 0.8 || Math.abs(s.p[0].clone().sub(P0).dot(n)) > thick) continue;
      const tri = s.p.map((p, k) => { const d = p.clone().sub(P0); return { x: d.dot(u), y: d.dot(w), b: [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0] }; });
      const pieces = subtract(tri, H);
      if (!pieces) continue;
      cut++;
      if (s.t != null) { const i0 = I[s.t * 3]; I[s.t * 3 + 1] = I[s.t * 3 + 2] = i0; } else drop.add(s.k);
      for (const poly of pieces) for (let k = 1; k < poly.length - 1; k++) {
        const vs = [poly[0], poly[k], poly[k + 1]];
        add.push({ label: l, p: vs.map((q) => s.p[0].clone().multiplyScalar(q.b[0]).addScaledVector(s.p[1], q.b[1]).addScaledVector(s.p[2], q.b[2])),
          a: Object.fromEntries(names.map((nm) => [nm, vs.map((q) => s.a[nm][0].map((x, j) => x * q.b[0] + s.a[nm][1][j] * q.b[1] + s.a[nm][2][j] * q.b[2]))])) });
      }
    }
    if (!cut) return false;
    G.index.needsUpdate = true; G.boundsTree.refit();
    ed.patchTris = ed.patchTris.filter((_, k) => !drop.has(k)).concat(add);
    this.rebuildPatch(ed);
    return true;
  }
  attrNames(ed) { return Object.keys(ed.geo.attributes).filter((nm) => nm !== 'position' && !/^(skin|morph|tangent)/.test(nm)); }
  readAttr(A, i) { const r = []; for (let j = 0; j < A.itemSize; j++) r.push(A.getComponent ? A.getComponent(i, j) : [A.getX(i), A.getY(i), A.getZ(i), A.getW(i)][j]); return r; }
  rebuildPatch(ed) {
    const mesh = ed.mesh, T = ed.patchTris;
    if (!T.length) { if (ed.patch) { ed.patch.parent?.remove(ed.patch); ed.patch.geometry.dispose(); ed.patch = null; } return; }
    const g = new THREE.BufferGeometry(), pos = new Float32Array(T.length * 9);
    T.forEach((t, k) => t.p.forEach((p, j) => { pos[k * 9 + j * 3] = p.x; pos[k * 9 + j * 3 + 1] = p.y; pos[k * 9 + j * 3 + 2] = p.z; }));
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    for (const nm of this.attrNames(ed)) {
      const size = ed.geo.attributes[nm].itemSize, arr = new Float32Array(T.length * 3 * size);
      T.forEach((t, k) => t.a[nm].forEach((vals, j) => { for (let c = 0; c < size; c++) arr[(k * 3 + j) * size + c] = vals[c]; }));
      g.setAttribute(nm, new THREE.BufferAttribute(arr, size));
    }
    if (!ed.patch) {
      const m = Array.isArray(mesh.material) ? mesh.material.find(see) || mesh.material[0] : mesh.material;
      ed.patch = new THREE.Mesh(g, m); ed.patch.name = '__glasspatch';
      ed.patch.castShadow = false; ed.patch.receiveShadow = mesh.receiveShadow; ed.patch.renderOrder = mesh.renderOrder;
      mesh.add(ed.patch); ed.patch.updateMatrixWorld(true); // raycasts may come before the next frame
      this.patchOf.set(ed.patch, { mesh, ed });
    } else { ed.patch.geometry.dispose(); ed.patch.geometry = g; }
  }

  // ---------- Walls ----------
  // Every hit chips the surface; rounds landing close together dig a crater that grows with more fire.
  wallHit(e) {
    const p = e.point;
    let cl = null;
    for (const c of this.clusters) if (c.obj === e.object && c.p.distanceToSquared(p) < 0.0784) { cl = c; break; }
    if (!cl) { cl = { obj: e.object, p: p.clone(), n: e.normal.clone(), count: 0, crater: null }; this.clusters.push(cl); if (this.clusters.length > 500) this.clusters.shift(); }
    cl.count++; cl.p.lerp(p, 1 / cl.count);
    const col = this.surfaceColor(e.material), floor = this.floorUnder(p.x + e.normal.x * 0.3, p.y, p.z + e.normal.z * 0.3);
    for (let i = 0; i < 1 + (Math.random() < 0.5 ? 1 : 0); i++) this.chunk(p, e.normal, rand(0.012, 0.028), col, floor, 2.2);
    if (cl.count >= 4 && (cl.count - 4) % 3 === 0) {
      const size = Math.min(0.9, 0.26 + (cl.count - 4) * 0.045);
      if (cl.crater) this.dropDecal(cl.crater);
      cl.crater = this.addDecal({ object: e.object, point: cl.p, normal: cl.n }, this.M.crater, size, { depth: Math.max(0.15, size * 0.7), order: 9 });
      for (let i = 0; i < 4 + Math.floor(Math.random() * 4); i++) this.chunk(p, e.normal, rand(0.025, 0.07), col, floor, 2.8);
      this.combat.dust.emit(p, e.normal, 30, { speed: 2, spread: 0.9, color: [col.r, col.g, col.b, 0.8], life: 1.1, gravity: 2.5 });
      this.bump();
    }
  }
  surfaceColor(m) { return (m?.color && !m.userData?.fastGlass ? m.color.clone() : new THREE.Color(0.6, 0.58, 0.55)).lerp(new THREE.Color(0.55, 0.53, 0.5), 0.35); }
  chunk(p, n, size, col, floor, speed) {
    const v = n.clone().multiplyScalar(rand(0.6, 1) * speed).add(_v.set(rand(-1, 1), rand(-0.2, 1.2), rand(-1, 1)).multiplyScalar(speed * 0.45));
    this.chunks.spawn(p.clone().addScaledVector(n, 0.03), v, _s.set(size, size * rand(0.5, 1), size * rand(0.6, 1.1)), floor, col, size * 0.3);
  }
  addDecal(e, mat, size, { depth = 0.3, order = 9, up = null } = {}) {
    let geo;
    try { geo = decalGeometry(e.object, e.point, e.normal, up || new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)), size, size, depth); } catch (err) { return null; }
    const d = new THREE.Mesh(geo, mat);
    d.renderOrder = order; d.receiveShadow = true; d.userData.noAO = true; d.name = '__mark';
    d.userData.obj = e.object; d.userData.at = e.point.clone();
    this.root.add(d); this.decals.push(d);
    this.ride(d, e.object);
    while (this.decals.length > 160) this.dropDecal(this.decals[0]);
    this.v.requestRender();
    return d;
  }
  dropDecal(d) { const i = this.decals.indexOf(d); if (i >= 0) this.decals.splice(i, 1); d.parent?.remove(d); d.geometry.dispose(); }
  // Marks on a vehicle ride along with it when it is thrown.
  ride(mark, obj) {
    const pr = this.patchOf.get(obj), host = pr ? pr.mesh : obj, car = this.carOf.get(host) || this.figOf.get(host);
    if (!car) return;
    mark.matrixAutoUpdate = false;
    this.follow.push({ mark, car, inv: car.T.clone().invert() });
    this.place(this.follow[this.follow.length - 1]);
  }
  place(f) { f.mark.matrix.multiplyMatrices(f.car.T, f.inv); f.mark.matrixWorldNeedsUpdate = true; }

  // ---------- People and animals ----------
  // A hit kicks up a little dust and chips and makes the figure rock; the last one breaks it apart.
  figureHit(fig, e, dir) {
    if (fig.state !== 'ok') return false;
    fig.health -= 1;
    const col = this.surfaceColor(e.material);
    this.combat.dust.emit(e.point, e.normal, 14, { speed: 1.4, spread: 0.8, color: [col.r, col.g, col.b, 0.75], life: 0.7, gravity: 3 });
    for (let i = 0; i < 2; i++) this.chunk(e.point, e.normal, rand(0.008, 0.02), col, fig.base, 1.6);
    if (fig.health === fig.max - 1) this.bump();
    if (fig.health <= 0) { this.blowUp(fig, dir); return true; }
    this.rock(fig, dir, rand(0.05, 0.08));
    return false;
  }
  // A walking figure (people.js) flinches and runs; a still one rocks on its base.
  rock(fig, dir, amp) { if (fig.walker) fig.walker.hurt(dir); else this.wobble(fig, dir, amp); }
  hold(item) {
    if (item.saved) return;
    item.saved = item.nodes.map((n) => ({ node: n, matrix: n.matrix.clone(), auto: n.matrixAutoUpdate, world0: n.matrixWorld.clone(), parentInv: n.parent.matrixWorld.clone().invert() }));
    for (const s of item.saved) s.node.matrixAutoUpdate = false;
  }
  applyT(item) { for (const s of item.saved) { s.node.matrix.multiplyMatrices(s.parentInv, item.T).multiply(s.world0); s.node.matrixWorldNeedsUpdate = true; s.node.updateMatrixWorld(true); } }
  // Rock on its base, away from the shot, settling quickly.
  wobble(fig, dir, amp) {
    this.hold(fig);
    const axis = new THREE.Vector3().crossVectors(UP, new THREE.Vector3(dir.x, 0, dir.z)); if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0); axis.normalize();
    const prev = fig.wob ? Math.abs(fig.wob.cur || 0) : 0;
    fig.wob = { axis, amp: Math.min(0.22, prev + amp), t: 0, cur: 0, pivot: new THREE.Vector3(fig.c.x, fig.base, fig.c.z), f: 11 / Math.sqrt(Math.max(0.3, fig.h)) };
  }
  stepWobble(fig, dt) {
    const w = fig.wob; w.t += dt;
    w.cur = w.amp * Math.exp(-4.5 * w.t) * Math.sin(w.f * w.t);
    const done = w.t > 1.6;
    if (done) w.cur = 0;
    fig.T.makeTranslation(w.pivot.x, w.pivot.y, w.pivot.z).multiply(_m4.makeRotationAxis(w.axis, w.cur)).multiply(new THREE.Matrix4().makeTranslation(-w.pivot.x, -w.pivot.y, -w.pivot.z));
    this.applyT(fig);
    if (done) fig.wob = null;
  }
  // Break apart: the figure's surface is cut into pieces around a few seed points, each piece keeps its own
  // material and texture, and they are thrown out (away from the shot or a blast) to tumble and land.
  blowUp(fig, dir, blast = false) {
    if (fig.state !== 'ok') return;
    fig.state = 'gone'; fig.health = 0;
    if (fig.wob) { fig.wob.t = 99; this.stepWobble(fig, 0); }
    const pieces = this.fragment(fig);
    if (fig.walker) { fig.hidden = [[fig.walker.group, true]]; fig.walker.die(); } // the original is already out of sight
    else { fig.hidden = fig.nodes.map((n) => [n, n.visible]); for (const n of fig.nodes) n.visible = false; }
    const c = fig.c.clone(), floor = this.floorUnder(c.x, fig.base + 0.35, c.z);
    const d = new THREE.Vector3(dir.x, 0, dir.z).normalize(), kick = blast ? 2.2 : 1;
    for (const m of pieces) {
      const out = m.position.clone().sub(c); out.y *= 0.5; out.normalize();
      const v = out.multiplyScalar(rand(1.2, 3.2) * kick).add(_v.set(0, rand(1.2, 3.6) * Math.min(1.5, kick), 0)).addScaledVector(d, rand(0.6, 2.4) * kick);
      this.pieces.add(m, v, new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(3, 12)), floor);
    }
    // A puff of dust where it stood.
    const col = this.surfaceColor(matAt(fig.meshes[0])), k = Math.min(1.6, 0.5 + fig.h * 0.6);
    for (let i = 0; i < 14; i++) {
      // Kept clear of the floor, where a big flat sprite would show a hard edge.
      const s1 = rand(0.9, 1.5) * k, p = new THREE.Vector3(c.x + rand(-0.3, 0.3), Math.max(fig.base + s1 * 0.38, fig.base + rand(0.3, 0.9) * fig.h), c.z + rand(-0.3, 0.3));
      this.smoke.emit(p, new THREE.Vector3(rand(-0.7, 0.7), rand(0.4, 1.3), rand(-0.7, 0.7)), { life: rand(1.2, 2.2), s0: 0.35 * k, s1, c0: [0.62, 0.6, 0.57, 0.5], c1: [0.72, 0.7, 0.67], buoy: 0.3, drag: 1.6 });
    }
    this.combat.dust.emit(c, UP, 50, { speed: 2.6, spread: 1, color: [col.r, col.g, col.b, 0.8], life: 1.2, gravity: 2.5 });
    for (let i = 0; i < 10; i++) this.chunk(c.clone().add(_v.set(rand(-0.2, 0.2), rand(-0.4, 0.4) * fig.h, rand(-0.2, 0.2))), _s.set(rand(-1, 1), rand(0, 1), rand(-1, 1)).normalize().clone(), rand(0.015, 0.045), col, floor, 3);
    this.combat.dropMarks((mk) => fig.meshes.includes(mk.userData.obj));
    this.sound?.burst?.(c, Math.min(1, fig.h / 1.8));
    this.v.shadowsDirty();
    this.bump();
  }
  // Pieces are drawn from both sides (they are open shells of the surface) with a cached double-sided copy of
  // each material that keeps its shader extensions.
  pieceMat(m) {
    if (Array.isArray(m)) return m.map((x) => this.pieceMat(x));
    if (!m || m.side !== THREE.FrontSide) return m;
    let c = this.pmats.get(m);
    if (!c) { c = m.clone(); c.side = THREE.DoubleSide; c.onBeforeCompile = m.onBeforeCompile; c.customProgramCacheKey = m.customProgramCacheKey; c.userData.noEdit = true; this.pmats.set(m, c); }
    return c;
  }
  fragment(fig) {
    // Every triangle of the figure in world space, as a triangle soup. Big triangles (flat cut-out figures are
    // often a single quad) are split until no edge is longer than about a ninth of the figure's height.
    const maxE = Math.max(0.09, fig.h / 9), maxE2 = maxE * maxE, v = new THREE.Vector3(), n3 = new THREE.Matrix3();
    const ATTRS = ['uv', 'uv1', 'color'];
    const soups = [];
    let total = 0;
    for (const m of fig.walker ? fig.walker.meshes : fig.meshes) {
      if (!this.v.visibleChain(m) || !m.geometry?.attributes?.position) continue;
      m.updateWorldMatrix(true, false);
      const g = m.geometry, P = g.attributes.position, N = g.attributes.normal, names = ATTRS.filter((nm) => g.attributes[nm]);
      n3.getNormalMatrix(m.matrixWorld);
      const posed = fig.walker ? fig.walker.posed(m) : null; // a walking figure breaks apart in the pose it is in
      const corner = (i) => {
        if (posed) v.fromArray(posed.P, i * 3); else m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
        const c = { p: [v.x, v.y, v.z], n: null, a: names.map((nm) => { const A = g.attributes[nm], r = []; for (let q = 0; q < A.itemSize; q++) r.push(A.getComponent(i, q)); return r; }) };
        if (posed) c.n = [posed.N[i * 3], posed.N[i * 3 + 1], posed.N[i * 3 + 2]];
        else if (N) { v.fromBufferAttribute(N, i).applyMatrix3(n3).normalize(); c.n = [v.x, v.y, v.z]; }
        return c;
      };
      const mid = (a, b) => ({ p: a.p.map((x, k) => (x + b.p[k]) / 2), n: a.n && (() => { const r = a.n.map((x, k) => x + b.n[k]), L = Math.hypot(...r) || 1; return r.map((x) => x / L); })(), a: a.a.map((arr, j) => arr.map((x, k) => (x + b.a[j][k]) / 2)) });
      const d2 = (a, b) => (a.p[0] - b.p[0]) ** 2 + (a.p[1] - b.p[1]) ** 2 + (a.p[2] - b.p[2]) ** 2;
      const tris = [], grpOf = [];
      const push = (a, b, c, gi, depth) => {
        if (depth < 5 && Math.max(d2(a, b), d2(b, c), d2(c, a)) > maxE2) {
          const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
          push(a, ab, ca, gi, depth + 1); push(ab, b, bc, gi, depth + 1); push(ca, bc, c, gi, depth + 1); push(ab, bc, ca, gi, depth + 1);
          return;
        }
        tris.push([a, b, c]); grpOf.push(gi);
      };
      const I = g.index ? g.index.array : null, nT = (I ? I.length : P.count) / 3, grp = new Int32Array(nT);
      for (const gr of g.groups) for (let t = Math.floor(gr.start / 3); t < Math.min(nT, Math.floor((gr.start + gr.count) / 3)); t++) grp[t] = gr.materialIndex ?? 0;
      const cache = new Map(), at = (i) => { let c = cache.get(i); if (!c) { c = corner(i); cache.set(i, c); } return c; };
      for (let t = 0; t < nT; t++) push(at(I ? I[t * 3] : t * 3), at(I ? I[t * 3 + 1] : t * 3 + 1), at(I ? I[t * 3 + 2] : t * 3 + 2), grp[t], 0);
      soups.push({ m, tris, grpOf, names, sizes: names.map((nm) => g.attributes[nm].itemSize) });
      total += tris.length;
    }
    if (!total) return [];
    const cen = (tr, out) => out.set((tr[0].p[0] + tr[1].p[0] + tr[2].p[0]) / 3, (tr[0].p[1] + tr[1].p[1] + tr[2].p[1]) / 3, (tr[0].p[2] + tr[1].p[2] + tr[2].p[2]) / 3);
    // Seed points spread over the surface (each new one the farthest of a few random picks).
    const K = Math.round(THREE.MathUtils.clamp(6 + fig.h * 7, 6, 22) * Math.min(1, 6 / soups.length + 0.35));
    const pick = () => { let r = Math.floor(Math.random() * total); for (const sp of soups) { if (r < sp.tris.length) return cen(sp.tris[r], new THREE.Vector3()); r -= sp.tris.length; } return fig.c.clone(); };
    const seeds = [pick()];
    while (seeds.length < K) {
      let best = null, bd = -1;
      for (let j = 0; j < 6; j++) { const c = pick(); let d = Infinity; for (const q of seeds) d = Math.min(d, q.distanceToSquared(c)); if (d > bd) { bd = d; best = c; } }
      seeds.push(best);
    }
    // Each triangle goes to its nearest seed; one piece per seed and source mesh.
    const out = [], c = new THREE.Vector3();
    for (const sp of soups) {
      const buckets = new Map();
      sp.tris.forEach((tr, t) => {
        cen(tr, c); let bk = 0, bd = Infinity;
        for (let k = 0; k < seeds.length; k++) { const d = seeds[k].distanceToSquared(c); if (d < bd) { bd = d; bk = k; } }
        if (!buckets.has(bk)) buckets.set(bk, []); buckets.get(bk).push(t);
      });
      const multi = Array.isArray(sp.m.material);
      for (const tl of buckets.values()) {
        if (multi) tl.sort((a, b) => sp.grpOf[a] - sp.grpOf[b]);
        const n = tl.length * 3, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), att = sp.sizes.map((sz) => new Float32Array(n * sz)), cc = new THREE.Vector3();
        let hasN = true;
        tl.forEach((t, j) => sp.tris[t].forEach((co, k) => {
          const o = j * 3 + k; pos.set(co.p, o * 3); cc.x += co.p[0]; cc.y += co.p[1]; cc.z += co.p[2];
          if (co.n) nor.set(co.n, o * 3); else hasN = false;
          co.a.forEach((arr, q) => att[q].set(arr, o * sp.sizes[q]));
        }));
        cc.divideScalar(n);
        for (let i = 0; i < n; i++) { pos[i * 3] -= cc.x; pos[i * 3 + 1] -= cc.y; pos[i * 3 + 2] -= cc.z; }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (hasN) geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); else geo.computeVertexNormals();
        sp.names.forEach((nm, q) => geo.setAttribute(nm, new THREE.BufferAttribute(att[q], sp.sizes[q])));
        if (multi) { let st = 0; for (let j = 1; j <= tl.length; j++) if (j === tl.length || sp.grpOf[tl[j]] !== sp.grpOf[tl[st]]) { geo.addGroup(st * 3, (j - st) * 3, sp.grpOf[tl[st]]); st = j; } }
        const piece = new THREE.Mesh(geo, this.pieceMat(sp.m.material));
        piece.position.copy(cc); piece.castShadow = sp.m.castShadow; piece.receiveShadow = true; piece.name = '__piece'; piece.userData.noAO = true;
        out.push(piece);
      }
    }
    return out;
  }

  // ---------- Vehicles ----------
  carHit(car, e, dir) {
    if (car.state !== 'wreck' && !e.glass) this.dent(e.object, e.point, dir);
    if (car.state === 'wreck') { this.combat.sparks.emit(e.point, e.normal, 6, { speed: 3, spread: 0.8, color: [3, 2, 1, 1], life: 0.25 }); return; }
    car.health -= e.glass ? 0.3 : 1;
    // Where it has been hit most is where the smoke comes from (in the vehicle's own frame).
    car.hit.add(e.point.clone().applyMatrix4(car.T.clone().invert())); car.hitN++;
    if (!e.glass) this.combat.sparks.emit(e.point, e.normal, 10, { speed: 4, spread: 0.8, color: [3.2, 2.2, 1, 1], life: 0.3 });
    if (car.health <= 0) this.explode(car);
    else this.setState(car);
    if (car.hitN === 1) this.bump();
  }
  setState(car) {
    if (car.state === 'wreck') return;
    const k = car.health / car.max, s = k < 0.3 ? 'burning' : k < 0.6 ? 'smoking' : 'ok';
    if (s === car.state) return;
    car.state = s;
    if (s === 'burning' && !car.snd) { car.snd = this.sound?.fireLoop?.(this.centerOf(car)); car.snd?.set(0.35); }
    this.changed();
  }
  // Push the panel in around the hit, with smooth falloff, and re-light the dent. power scales the dent: a shot
  // is 1, a collision is as hard as the cars were closing.
  dent(mesh, point, dir, power = 1) {
    const ed = this.editable(mesh); if (!ed) return false;
    const g = ed.geo, P = g.attributes.position, N = g.attributes.normal;
    if (!ed.pos0) ed.pos0 = Float32Array.from({ length: P.count * 3 }, (_, i) => P.getComponent(Math.floor(i / 3), i % 3));
    const inv = mesh.matrixWorld.clone().invert(), sc = mesh.matrixWorld.getMaxScaleOnAxis() || 1;
    const pl = point.clone().applyMatrix4(inv), dl = dir.clone().transformDirection(inv);
    const k = THREE.MathUtils.clamp(power, 0.5, 3);
    const R = rand(0.16, 0.24) * Math.sqrt(k) / sc, depth = rand(0.03, 0.05) * k / sc, cap = 0.16 * Math.max(1, k) / sc, R2 = R * R;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox.clone().expandByScalar(R).containsPoint(pl)) return false;
    const flag = ed.flag || (ed.flag = new Uint8Array(P.count)); flag.fill(0);
    const w = new Float32Array(P.count); let moved = 0;
    const v = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i);
      const d2 = v.distanceToSquared(pl); if (d2 >= R2) continue;
      const k = (1 - d2 / R2) ** 2;
      v.addScaledVector(dl, depth * k);
      const o = ed.pos0, dx = v.x - o[i * 3], dy = v.y - o[i * 3 + 1], dz = v.z - o[i * 3 + 2], L = Math.hypot(dx, dy, dz);
      if (L > cap) v.set(o[i * 3] + dx / L * cap, o[i * 3 + 1] + dy / L * cap, o[i * 3 + 2] + dz / L * cap);
      P.setXYZ(i, v.x, v.y, v.z); flag[i] = 1; w[i] = k; moved++;
    }
    if (!moved) return false;
    if (N) {
      const I = g.index.array, acc = new Float32Array(P.count * 3), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      for (let t = 0; t < I.length; t += 3) {
        const i0 = I[t], i1 = I[t + 1], i2 = I[t + 2];
        if (!(flag[i0] || flag[i1] || flag[i2])) continue;
        a.fromBufferAttribute(P, i0); b.fromBufferAttribute(P, i1); c.fromBufferAttribute(P, i2);
        c.sub(b); a.sub(b); c.cross(a); // area-weighted face normal
        for (const i of [i0, i1, i2]) if (flag[i]) { acc[i * 3] += c.x; acc[i * 3 + 1] += c.y; acc[i * 3 + 2] += c.z; }
      }
      const n0 = new THREE.Vector3(), n1 = new THREE.Vector3();
      for (let i = 0; i < P.count; i++) {
        if (!flag[i]) continue;
        n1.set(acc[i * 3], acc[i * 3 + 1], acc[i * 3 + 2]); if (n1.lengthSq() < 1e-20) continue;
        n1.normalize(); n0.fromBufferAttribute(N, i);
        if (n1.dot(n0) < 0) n1.negate();
        n0.lerp(n1, Math.min(1, w[i] * 2.5)).normalize();
        N.setXYZ(i, n0.x, n0.y, n0.z);
      }
      N.needsUpdate = true;
    }
    P.needsUpdate = true;
    g.boundsTree.refit(); g.computeBoundingSphere();
    this.v.shadowsDirty();
    return true;
  }
  // A collision rather than a shot. A car being driven, and one that has been knocked aside, are both taken off
  // the damage system's books - it holds a registered car's parts where they stood, which is the opposite of what
  // a moving car wants - so this works on the panel alone and leaves health, smoke and wrecking to gunfire.
  crash(mesh, point, dir, power = 1) {
    if (!this.enabled || !mesh || !point) return false;
    if (this.carOf.get(mesh)?.state === 'wreck') return false;
    if (!this.dent(mesh, point, dir, power)) return false;
    this.combat?.sparks?.emit(point, dir.clone().negate(), 7, { speed: 3, spread: 0.9, color: [3, 2.2, 1, 1], life: 0.26 });
    this.bump();
    return true;
  }
  emitters(car) {
    if (car.state === 'wreck') return car.fires;
    const o = car.ob, h = car.hitN ? car.hit.clone().divideScalar(car.hitN) : o.c.clone();
    return [new THREE.Vector3(h.x, o.y1 - 0.18, h.z)];
  }
  // Smoke, then flames, from a damaged vehicle; a burning wreck after it blows.
  burn(car, dt) {
    car.t += dt;
    let sRate = 0, fRate = 0, dark = 0, fk = 0, sk = 1;
    if (car.state === 'smoking') { sRate = 9; dark = 0.15; }
    else if (car.state === 'burning') { sRate = 22; fRate = 40; dark = 0.6; fk = 0.45; }
    else if (car.state === 'wreck') {
      const t = car.t; fk = t < 9 ? 1 : Math.max(0, 1 - (t - 9) / 16); sk = t < 30 ? 1 : Math.max(0, 1 - (t - 30) / 30);
      fRate = 130 * fk; sRate = (6 + 24 * sk) * Math.max(0.25, sk); dark = 0.9 * Math.max(fk, 0.4);
      if (!fk && !sk) return false;
    }
    if (car.snd && (car.sndT = (car.sndT || 0) - dt) <= 0) { car.sndT = 0.15; car.snd.set(fk, this.centerOf(car)); if (car.state === 'wreck' && !fk) { car.snd.stop(); car.snd = null; } }
    const pts = this.emitters(car), p = new THREE.Vector3(), v = new THREE.Vector3();
    car.acc.s += sRate * dt; car.acc.f += fRate * dt;
    while (car.acc.s >= 1) {
      car.acc.s--;
      p.copy(pts[Math.floor(Math.random() * pts.length)]).add(_v.set(rand(-0.25, 0.25), rand(0, 0.15), rand(-0.25, 0.25))).applyMatrix4(car.T);
      const g = 0.5 - 0.42 * dark;
      this.smoke.emit(p, v.set(rand(-0.25, 0.25), rand(0.7, 1.4), rand(-0.25, 0.25)), { life: rand(2.6, 4.6) * (car.state === 'wreck' ? 1.4 : 1), s0: rand(0.35, 0.6), s1: rand(2.2, 3.4) * (car.state === 'wreck' ? 1.4 : 1), c0: [g, g * 0.97, g * 0.94, 0.5 + 0.3 * dark], c1: [g + 0.12, g * 0.97 + 0.12, g * 0.94 + 0.12], buoy: 0.5, drag: 0.6 });
    }
    while (car.acc.f >= 1) {
      car.acc.f--;
      p.copy(pts[Math.floor(Math.random() * pts.length)]).add(_v.set(rand(-0.35, 0.35), rand(-0.05, 0.1), rand(-0.35, 0.35))).applyMatrix4(car.T);
      this.fire.emit(p, v.set(rand(-0.25, 0.25), rand(1.1, 2.3), rand(-0.25, 0.25)), { life: rand(0.25, 0.6), s0: rand(0.45, 0.8) * (0.55 + 0.45 * fk), s1: rand(0.1, 0.25), c0: [2.6, 1.35, 0.45, 0.55], c1: [1.1, 0.22, 0.04], buoy: 2.2, drag: 1.4 });
    }
    return true;
  }

  explode(car) {
    if (car.state === 'wreck') return;
    if (car.snd) { car.snd.stop(); car.snd = null; }
    car.state = 'wreck'; car.t = 0; car.health = 0;
    // The ground under a parked vehicle is where its wheels touch (a ray down would land on its own floor pan).
    const o = car.ob, h = o.y1 - o.y0, c = this.centerOf(car), floor = car.body ? this.floorUnder(c.x, c.y, c.z) : o.y0;
    // Fireball, smoke column, sparks and flying metal.
    const p = new THREE.Vector3(), v = new THREE.Vector3();
    const inBox = () => p.set(0, 0, 0).addScaledVector(o.u, rand(-0.8, 0.8) * o.ex).addScaledVector(o.w, rand(-0.8, 0.8) * o.ez).add(_v.set(0, rand(-0.3, 0.4) * h, 0)).add(c);
    for (let i = 0; i < 70; i++) { inBox(); v.copy(p).sub(c).normalize().multiplyScalar(rand(2, 7)).add(_v.set(0, rand(1, 3.5), 0)); this.fire.emit(p, v, { life: rand(0.45, 1.0), s0: rand(0.7, 1.2), s1: rand(1.8, 2.8), c0: [1.7, 0.8, 0.24, 0.5], c1: [0.6, 0.12, 0.02], buoy: 2.5, drag: 2.4 }); }
    for (let i = 0; i < 60; i++) { inBox(); v.copy(p).sub(c).normalize().multiplyScalar(rand(1, 4)).add(_v.set(0, rand(1.5, 3.5), 0)); this.smoke.emit(p, v, { life: rand(3.5, 6.5), s0: rand(1.0, 1.8), s1: rand(4.5, 7), c0: [0.04, 0.036, 0.032, 0.9], c1: [0.24, 0.23, 0.22], buoy: 0.8, drag: 1.3 }); }
    this.combat.sparks.emit(c, UP, 80, { speed: 10, spread: 1.0, color: [3.5, 2.3, 1, 1], life: 1.2, gravity: 9.8 });
    const metal = new THREE.Color();
    for (let i = 0; i < 30; i++) {
      inBox(); const s = rand(0.06, 0.3);
      const k = rand(0.03, 0.12); metal.setRGB(k * 1.05, k, k * 0.95);
      this.chunks.spawn(p, v.copy(p).sub(c).setY(0).normalize().multiplyScalar(rand(3, 10)).add(_v.set(0, rand(3, 9), 0)), _s.set(s, s * rand(0.2, 0.6), s * rand(0.5, 1.2)), floor, metal, s * 0.12);
    }
    // Windows blow out.
    const tint = new THREE.Color(0.8, 0.88, 0.9);
    for (const m of car.meshes) {
      if (!m.visible || !see(matAt(m))) continue;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
      for (let i = 0; i < 18; i++) { p.set(rand(b.min.x, b.max.x), rand(b.min.y, b.max.y), rand(b.min.z, b.max.z)); this.shard(p, v.copy(p).sub(c).normalize().multiplyScalar(rand(3, 8)).add(_v.set(0, rand(1, 4), 0)), tint, floor); }
    }
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.T.flash, color: new THREE.Color(3, 2, 1.1), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    sp.position.copy(c); sp.scale.setScalar(o.ex * 1.7); sp.renderOrder = 15; sp.name = '__fx';
    this.root.add(sp); this.flashes.push({ s: sp, t: 0, life: 0.22, s0: o.ex * 1.7 });
    this.combat.dropMarks((m) => car.meshes.includes(m.userData.obj) && see(matAt(m.userData.obj)));
    this.char(car);
    car.fires = Array.from({ length: 6 }, () => o.c.clone().addScaledVector(o.u, rand(-0.7, 0.7) * o.ex).addScaledVector(o.w, rand(-0.6, 0.6) * o.ez).setY(o.y0 + h * rand(0.45, 0.8)));
    if (!car.still) this.launch(car, c);
    this.blast(c, car);
    this.sound?.explode?.(c);
    car.snd = this.sound?.fireLoop?.(c); car.snd?.set(1, c);
    const cam = this.v.camera.position;
    this.onShake?.(THREE.MathUtils.clamp(1.15 - cam.distanceTo(c) / 30, 0, 1));
    this.bump();
  }
  // Burnt out: every surface charred, glass gone.
  char(car) {
    car.mats = new Map();
    for (const m of car.meshes) {
      car.mats.set(m, { material: m.material, visible: m.visible, castShadow: m.castShadow });
      if (!Array.isArray(m.material) && see(m.material)) { m.visible = false; continue; }
      m.material = Array.isArray(m.material) ? m.material.map((x) => (see(x) ? this.M.hidden : this.M.char)) : this.M.char;
      m.castShadow = true;
    }
    this.v.shadowsDirty();
  }
  // The blast: nearby vehicles take damage (and may go up too), windows in reach break, walls and ground scorch.
  blast(c, car) {
    for (const o of this.cars) {
      if (o === car || o.state === 'wreck' || this.pending.some((p) => p.car === o)) continue;
      const d = this.centerOf(o).distanceTo(c); if (d > 9) continue;
      o.health -= o.max * 1.15 * (1 - d / 9);
      if (o.health <= 0) this.pending.push({ car: o, t: rand(0.35, 0.9) }); else this.setState(o);
    }
    // People and animals within 7 m are thrown apart; a little further out they only rock.
    for (const f of this.figures) {
      if (f.state !== 'ok' || this.pending.some((p) => p.fig === f)) continue;
      const away = f.c.clone().sub(c); away.y = 0; const d = away.length(); if (d > 10) continue;
      away.normalize();
      if (d < 7) this.pending.push({ fig: f, dir: away, t: d / 60 + rand(0, 0.05) }); else this.rock(f, away, 0.12);
    }
    const own = new Set(car.meshes), origin = c.clone().add(_v.set(0, 0.25, 0));
    const ray = (dir, far) => {
      this.rc.set(origin, dir); this.rc.far = far; this.rc.firstHitOnly = false; this.rc.camera = this.v.camera;
      const hits = this.rc.intersectObjects([this.v.modelRoot, this.v.groundMesh], true);
      this.rc.far = Infinity; this.rc.firstHitOnly = true;
      return hits.find((x) => !own.has(x.object) && (x.object.name === '__glasspatch' || !(x.object.name || '').startsWith('__')) && this.v.visibleChain(x.object) && matAt(x.object, x.face?.materialIndex)?.visible !== false) || null;
    };
    const norm = (x) => { const n = x.face ? x.face.normal.clone().transformDirection(x.object.matrixWorld) : UP.clone(); return n; };
    const g = ray(DOWN, 6);
    if (g) { const n = norm(g); if (n.y < 0) n.negate(); this.addDecal({ object: g.object, point: g.point, normal: n }, this.M.scorch, rand(4.6, 6), { depth: 2.2, order: 8 }); }
    let scorched = 0;
    const N = 56;
    for (let i = 0; i < N; i++) {
      const y = 1 - (i + 0.5) / N * 1.3; if (y < -0.3) break;
      const r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996;
      const dir = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r).normalize();
      const hh = ray(dir, 8); if (!hh) continue;
      const m = matAt(hh.object, hh.face?.materialIndex), n = norm(hh); if (n.dot(dir) > 0) n.negate();
      const e = { point: hh.point, normal: n, object: hh.object, material: m, glass: see(m), faceIndex: hh.faceIndex, instanceId: hh.instanceId };
      if (e.glass) {
        const pr = this.patchOf.get(hh.object), host = pr ? pr.mesh : hh.object;
        if (this.glassHit(e, dir, host, pr, this.carOf.get(host), true)?.broke) this.sound?.shatter?.(hh.point, 0.7);
      } else if (hh.distance < 3.6 && scorched < 5 && hh.object !== this.v.groundMesh && !this.carOf.get(hh.object)) {
        scorched++; this.addDecal(e, this.M.scorch, rand(1.8, 2.8), { depth: 1, order: 8 });
      }
    }
  }

  // ---------- Rigid body for a thrown vehicle ----------
  // A box (narrower over the cabin) with contact points: each step, gravity, then a ray from the centre to each
  // point finds where it has pushed into the building or the ground, then impulses with friction push it back.
  launch(car, c) {
    const o = car.ob, h = o.y1 - o.y0;
    car.saved = car.nodes.map((n) => ({ node: n, matrix: n.matrix.clone(), auto: n.matrixAutoUpdate, world0: n.matrixWorld.clone(), parentInv: n.parent.matrixWorld.clone().invert() }));
    for (const s of car.saved) s.node.matrixAutoUpdate = false;
    const x0 = new THREE.Vector3(o.c.x, o.y0 + h * 0.42, o.c.z);
    const b = { x0, x: x0.clone(), q: new THREE.Quaternion(), v: new THREE.Vector3(), w: new THREE.Vector3(), pts: [], t: 0, rest: 0, acc: 0, statics: [], crashT: 0 };
    const add = (a, bb, y) => b.pts.push(new THREE.Vector3().addScaledVector(o.u, a * o.ex).addScaledVector(o.w, bb * o.ez).setY(o.y0 + y * h - x0.y));
    for (const sa of [-1, 1]) for (const sb of [-1, 1]) { add(sa * 0.95, sb * 0.95, 0); add(sa * 0.55, sb * 0.78, 1); add(sa, sb, 0.45); }
    for (const sb of [-1, 1]) { add(0, sb, 0.15); add(0, sb * 0.8, 1); }
    // Inverse inertia of a box (unit mass) in the vehicle's axes, turned into world axes.
    const a2 = (2 * o.ex) ** 2, h2 = h * h, d2 = (2 * o.ez) ** 2;
    const R0 = new THREE.Matrix3().set(o.u.x, 0, o.w.x, o.u.y, 1, o.w.y, o.u.z, 0, o.w.z);
    const D = new THREE.Matrix3().set(12 / (h2 + d2), 0, 0, 0, 12 / (a2 + d2), 0, 0, 0, 12 / (a2 + h2));
    b.Iinv0 = R0.clone().multiply(D).multiply(R0.clone().transpose());
    const away = new THREE.Vector3(rand(-1, 1), 0, rand(-1, 1)).normalize();
    b.v.set(0, rand(5.5, 7.5), 0).addScaledVector(away, rand(0.6, 2));
    b.w.set(rand(-1, 1), 0, rand(-1, 1)).normalize().multiplyScalar(rand(2.5, 5)).add(_v.set(0, rand(-1.2, 1.2), 0));
    const near = new THREE.Box3(new THREE.Vector3(o.c.x - 16, o.y0 - 6, o.c.z - 16), new THREE.Vector3(o.c.x + 16, o.y1 + 14, o.c.z + 16)), tb = new THREE.Box3();
    this.model.traverse((m) => {
      if (!m.isMesh || this.carOf.get(m) === car || (m.name || '').startsWith('__') || !this.v.visibleChain(m)) return;
      if (!Array.isArray(m.material) && see(m.material)) return;
      if (tb.setFromObject(m).intersectsBox(near)) b.statics.push(m);
    });
    if (this.v.groundMesh.visible) b.statics.push(this.v.groundMesh);
    b.floor = Math.min(this.v.bounds?.min.y ?? 0, o.y0) - 0.002;
    car.body = b;
  }
  physRay(b, origin, dir, far) {
    const rc = this.rc; rc.set(origin, dir); rc.far = far; rc.firstHitOnly = true;
    const hits = rc.intersectObjects(b.statics, false);
    rc.far = Infinity;
    for (const x of hits) {
      const m = matAt(x.object, x.face?.materialIndex); if (!m || m.visible === false || see(m)) continue;
      const n = x.face ? x.face.normal.clone().transformDirection(x.object.matrixWorld) : UP.clone();
      if (n.dot(dir) > 0) n.negate();
      return { d: x.distance, n };
    }
    return null;
  }
  simulate(car, dt) {
    const b = car.body, H = 1 / 240;
    b.acc += Math.min(dt, 0.05);
    let n = 0;
    while (b.acc >= H && n < 12 && !b.sleep) { this.step(car, b, H); b.acc -= H; n++; }
    car.T.makeRotationFromQuaternion(b.q).setPosition(b.x0.clone().applyQuaternion(b.q).negate().add(b.x));
    for (const s of car.saved) { s.node.matrix.multiplyMatrices(s.parentInv, car.T).multiply(s.world0); s.node.matrixWorldNeedsUpdate = true; s.node.updateMatrixWorld(true); }
    if (b.sleep) car.body = null;
  }
  step(car, b, h) {
    b.t += h; b.crashT -= h;
    b.v.y -= 9.81 * h;
    b.w.multiplyScalar(Math.exp(-0.3 * h));
    b.x.addScaledVector(b.v, h);
    const q = b.q, w = b.w;
    _q.set(w.x, w.y, w.z, 0).multiply(q);
    q.set(q.x + 0.5 * h * _q.x, q.y + 0.5 * h * _q.y, q.z + 0.5 * h * _q.z, q.w + 0.5 * h * _q.w).normalize();
    const R = new THREE.Matrix3().setFromMatrix4(_m4.makeRotationFromQuaternion(q));
    const Iinv = R.clone().multiply(b.Iinv0).multiply(R.clone().transpose());
    const contacts = [];
    for (const r0 of b.pts) {
      const r = r0.clone().applyQuaternion(q), L = r.length(), dir = r.clone().divideScalar(L);
      let n = null, depth = 0;
      const hit = this.physRay(b, b.x, dir, L);
      if (hit) { n = hit.n; depth = (L - hit.d) * Math.max(0.05, -dir.dot(n)); }
      const py = b.x.y + r.y;
      if (py < b.floor && b.floor - py > depth) { n = UP; depth = b.floor - py; }
      if (n && depth > 0) contacts.push({ r, n, depth });
    }
    let hard = 0, at = null;
    const vp = new THREE.Vector3(), t1 = new THREE.Vector3(), rn = new THREE.Vector3(), tt = new THREE.Vector3();
    for (let it = 0; it < 6; it++) for (const c of contacts) {
      vp.crossVectors(w, c.r).add(b.v);
      const vn = vp.dot(c.n);
      if (vn >= 0) continue;
      if (it === 0 && -vn > hard) { hard = -vn; at = c.r; }
      rn.crossVectors(c.r, c.n); t1.copy(rn).applyMatrix3(Iinv);
      const k = 1 + _v.crossVectors(t1, c.r).dot(c.n);
      const j = -(1 + (vn < -2.5 ? 0.22 : 0)) * vn / k;
      b.v.addScaledVector(c.n, j); w.addScaledVector(t1, j);
      // Friction, up to 0.7 of the push.
      vp.crossVectors(w, c.r).add(b.v); vp.addScaledVector(c.n, -vp.dot(c.n));
      const vt = vp.length();
      if (vt > 1e-5) {
        tt.copy(vp).divideScalar(vt); rn.crossVectors(c.r, tt); t1.copy(rn).applyMatrix3(Iinv);
        const kt = 1 + _v.crossVectors(t1, c.r).dot(tt), jt = Math.min(vt / kt, 0.7 * j);
        b.v.addScaledVector(tt, -jt); w.addScaledVector(t1, -jt);
      }
    }
    if (contacts.length) {
      let deep = contacts[0]; for (const c of contacts) if (c.depth > deep.depth) deep = c;
      b.x.addScaledVector(deep.n, Math.max(0, deep.depth - 0.002) * 0.6);
      w.multiplyScalar(Math.exp(-1.5 * h)); // scraping along the ground
    }
    if (hard > 2.2 && b.crashT <= 0) {
      b.crashT = 0.18;
      const p = b.x.clone().add(at);
      this.sound?.crash?.(p, Math.min(1, hard / 8));
      this.combat.sparks.emit(p, UP, Math.round(8 + hard * 3), { speed: 4, spread: 1, color: [3, 2, 1, 1], life: 0.4 });
      this.combat.dust.emit(p, UP, 20, { speed: 1.6, spread: 1, color: [0.45, 0.43, 0.4, 0.6], life: 1.2, gravity: 1 });
    }
    if (contacts.length >= 3 && b.v.lengthSq() < 0.05 && w.lengthSq() < 0.05 && b.t > 0.6) b.rest += h; else b.rest = 0;
    if (b.rest > 0.35 || b.t > 14) b.sleep = true;
  }

  // ---------- Every frame ----------
  update(dt) {
    if (!dt) return;
    let busy = false, moving = false;
    for (let i = this.pending.length - 1; i >= 0; i--) { const p = this.pending[i]; p.t -= dt; busy = true; if (p.t <= 0) { this.pending.splice(i, 1); if (p.fig) this.blowUp(p.fig, p.dir, true); else this.explode(p.car); } }
    for (const f of this.figures) if (f.wob) { this.stepWobble(f, Math.min(dt, 0.05)); moving = true; busy = true; }
    if (this.pieces.update(dt)) { busy = true; this.v.shadowsDirty(); }
    for (const car of this.cars) {
      if (car.body) { this.simulate(car, dt); moving = true; busy = true; }
      if (car.state !== 'ok' && this.burn(car, dt)) busy = true;
    }
    if (moving) { for (let i = this.follow.length - 1; i >= 0; i--) { const f = this.follow[i]; if (!f.mark.parent) this.follow.splice(i, 1); else this.place(f); } this.v.shadowsDirty(); }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]; f.t += dt; busy = true;
      if (f.s) { const k = f.t / f.life; f.s.material.opacity = Math.max(0, 1 - k); f.s.scale.setScalar(f.s0 * (1 + k * 1.2)); }
      else if (f.box) f.box.material.opacity = Math.max(0, 1 - Math.max(0, f.t - f.life * 0.6) / (f.life * 0.4));
      if (f.t >= f.life) { this.dropFlash(f); this.flashes.splice(i, 1); }
    }
    const light = this.v.sunDir ? 0.3 + 0.7 * smooth(THREE.MathUtils.clamp((this.v.sunDir.y + 0.08) / 0.38, 0, 1)) : 1;
    this.smoke.mat.uniforms.uLight.value = this.v.S?.env?.mode === 'sky' ? light : 0.9;
    const hh = this.v.renderer.getDrawingBufferSize(_v2).y / 2;
    this.smoke.mat.uniforms.uHalfH.value = this.fire.mat.uniforms.uHalfH.value = hh;
    if (this.smoke.update(dt)) busy = true;
    if (this.fire.update(dt)) busy = true;
    if (this.shards.update(dt)) busy = true;
    if (this.chunks.update(dt)) busy = true;
    if (busy) this.v.requestRender();
  }

  // ---------- Repair ----------
  repair(quiet = false) {
    for (const car of this.cars) this.restoreCar(car);
    for (const f of this.figures) this.restoreFig(f);
    for (const m of this.pmats.values()) m.dispose();
    this.pmats.clear();
    for (const [mesh, ed] of this.edits) {
      mesh.geometry = ed.orig;
      ed.geo.disposeBoundsTree?.(); ed.geo.dispose();
      if (ed.patch) { ed.patch.parent?.remove(ed.patch); ed.patch.geometry.dispose(); }
    }
    this.edits.clear();
    for (const [mesh, map] of this.inst) { for (const [i, r] of map) if (r.m) mesh.setMatrixAt(i, r.m); mesh.instanceMatrix.needsUpdate = true; }
    this.inst.clear();
    this.clearEffects();
    this.combat.clear(false);
    this.count = 0;
    this.v.shadowsDirty(); this.v.requestRender(4);
    if (!quiet) this.changed();
  }
  restoreCar(car) {
    if (car.saved) { for (const s of car.saved) { s.node.matrix.copy(s.matrix); s.node.matrixAutoUpdate = s.auto; s.node.matrixWorldNeedsUpdate = true; s.node.updateMatrixWorld(true); } car.saved = null; }
    if (car.mats) { for (const [m, s] of car.mats) { m.material = s.material; m.visible = s.visible; m.castShadow = s.castShadow; } car.mats = null; }
    car.snd?.stop(); car.snd = null;
    Object.assign(car, { health: car.max, state: 'ok', body: null, hitN: 0, t: 0, fires: null, acc: { s: 0, f: 0 } });
    car.T.identity(); car.hit.set(0, 0, 0);
  }
  restoreFig(f) {
    if (f.saved) { for (const s of f.saved) { s.node.matrix.copy(s.matrix); s.node.matrixAutoUpdate = s.auto; s.node.matrixWorldNeedsUpdate = true; s.node.updateMatrixWorld(true); } f.saved = null; }
    if (f.hidden) { for (const [n, vis] of f.hidden) n.visible = vis; f.hidden = null; }
    Object.assign(f, { health: f.max, state: 'ok', wob: null }); f.T.identity();
    f.walker?.revive();
  }
  // Sprites share one geometry inside three.js: only the outline box owns its geometry.
  dropFlash(f) { const o = f.s || f.box; o.parent?.remove(o); o.material.dispose(); if (f.box) f.box.geometry.dispose(); }
  clearEffects() {
    while (this.decals.length) this.dropDecal(this.decals[0]);
    for (const f of this.flashes) this.dropFlash(f);
    this.clusters = []; this.follow = []; this.pending = []; this.flashes = [];
    this.smoke.clear(); this.fire.clear(); this.shards.clear(); this.chunks.clear(); this.pieces.clear();
  }
}
