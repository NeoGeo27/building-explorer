// Objects to drop into the scene: a small library of ready-made models (cars and a scooter) that you place by
// clicking where they should go. A see-through copy follows the pointer and stands on whatever floor is under it;
// R or the mouse wheel turns it, a click drops it in (a short fall and a bump), Esc cancels.
// Placed objects become part of the model: they cast shadows, you bump into them in walk mode, cars can be shot
// and blown up with Damage on, walking people steer round them, and they are saved per model, in project files
// and in GLB exports. Each keeps its spot when the model's units change.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { HOUSEHOLD } from './household.js';
import { TRAFFIC } from './traffic.js';
import { PLANTS } from './plants.js';
import { textureSharpness } from './textures.js';
import { FIRES } from './fires.js';
import { buildFireObject, prepFireInstance, tickFire, pixelScale } from './fire.js';
import { RIGS, frontReach } from './cats.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const CC_BY = 'https://creativecommons.org/licenses/by/4.0/', CC_BY_NC_ND = 'https://creativecommons.org/licenses/by-nc-nd/4.0/';
export const LIBRARY = [
  { id: 'subaru-legacy-wagon', name: 'Subaru Legacy Wagon', kind: 'car', note: 'Estate car · 4.6 m', file: './models/subaru_legacy_wagon.glb', thumb: './models/subaru_legacy_wagon.png',
    credit: { title: 'Subaru Legacy Wagon', author: 'dmas', url: 'https://sketchfab.com/3d-models/subaru-legacy-wagon-5f7ec7fc00e64c8e88669160c93ce877', license: 'CC BY 4.0', licenseUrl: CC_BY } },
  // Non-commercial, no derivatives: the file is shipped exactly as published; it is only placed (and centred on its
  // base) when loaded.
  { id: 'bmw-m5-e39', name: 'BMW M5 (E39)', kind: 'car', note: 'Saloon, retro low-poly · 4.8 m', file: './models/bmw_m5_e39.glb', thumb: './models/bmw_m5_e39.png', restricted: 'Non-commercial use only',
    credit: { title: 'BMW M5 (E39) [GT2/PSX Style]', author: 'Samuel M. Liberato', url: 'https://sketchfab.com/3d-models/bmw-m5-e39-gt2psx-style-59ea3ead89784ec3baa3437ce0093308', license: 'CC BY-NC-ND 4.0', licenseUrl: CC_BY_NC_ND } },
  // Both shipped as one fused mesh; tools/vehicles.mjs cut them into body and wheels (and the scooter's steering
  // column), turned them to face +z, sized them to life and re-encoded the textures.
  { id: 'cyberpunk-car', name: 'Cyberpunk Car', kind: 'car', note: 'Neon-rimmed coupé · 4.9 m', file: './models/cyberpunk_car.glb', thumb: './models/cyberpunk_car.png',
    credit: { title: 'Cyberpunk car', author: '4d_Bob', url: 'https://sketchfab.com/3d-models/cyberpunk-car-b4301ff99d214d16a7a43708a5866bf0', license: 'CC BY 4.0', licenseUrl: CC_BY } },
  { id: 'electric-scooter', name: 'Electric Scooter', kind: 'car', note: 'Stand-up e-scooter · 1.1 m · ride it', file: './models/electric_scooter.glb', thumb: './models/electric_scooter.png',
    credit: { title: 'Electric Scooter', author: 'Gest.lt', url: 'https://sketchfab.com/3d-models/electric-scooter-f3785071e9244d83ba311b7da48a1085', license: 'CC BY 4.0', licenseUrl: CC_BY } },
  // Detailed vehicles, supplied ready for the web: already facing +z, standing on the ground and split into
  // body, cabin and wheels. Far heavier than the traffic fleet - the Transporter alone is most of a frame's
  // budget for the other forty-three put together - so they are for the foreground, not for filling a street.
  { id: 'vw-transporter-t5', name: 'VW Transporter T5', kind: 'car', group: 'utility', note: 'Panel van \u00b7 4.7 m \u00b7 detailed, with an interior', file: './models/vw_transporter_t5.glb', thumb: './models/vw_transporter_t5.png',
    restricted: 'Source not stated, and the vehicle is a recognisable production model: check your rights before you publish.', credit: { title: 'VW Transporter T5 (archviz)' } },
  { id: 'tacoma-trd-2024', name: 'Toyota Tacoma TRD', kind: 'car', group: 'utility', note: 'Double-cab pickup \u00b7 5.4 m \u00b7 detailed, with an interior', file: './models/tacoma_trd_2024.glb', thumb: './models/tacoma_trd_2024.png',
    restricted: 'Source not stated, and the vehicle is a recognisable production model: check your rights before you publish.', credit: { title: 'Toyota Tacoma TRD 2024 (archviz)' } },
  // A living thing: it stays where it is put only as a home, and wanders from there (birds.js walks it).
  // The four cars parked in the 47 Wakefield Road scene, taken out of the building file (tools/scene/build.mjs)
  // with their wheels separated, so they stand where they were and can be driven.
  ...[['scene-tesla', 'Electric Saloon', 'Quiet and quick · 4.5 m'], ['scene-suv', 'SUV', 'Family four-wheel drive · 4.7 m'], ['scene-jeep', 'Small Jeep', 'Short off-roader · 4.2 m'], ['scene-ford', 'Hatchback', 'Everyday runabout · 4.5 m']].map(([id, name, note]) => ({
    id, name, kind: 'car', note, file: `./models/${id.replace('-', '_')}.glb`, thumb: `./models/${id.replace('-', '_')}.png`,
    credit: { title: '47 Wakefield Road Favona Development', author: 'MyStudioNZ', url: 'https://sketchfab.com/3d-models/47-wakefield-road-favona-development-ee721d8d021445d1a975c9cc1512dd0c', license: 'CC BY 4.0', licenseUrl: CC_BY } })),
  // The same bird at the size of a small car: walk up to it and press E to ride it.
  { id: 'giant-kiwi', name: 'Giant Kiwi', kind: 'mount', height: 1.9, note: 'A kiwi the size of a car · 1.9 m tall · ride it', file: './models/bird_kiwi.glb', thumb: './models/bird_kiwi.png',
    credit: { title: 'Low Poly Kiwi Run', author: 'naomimoore', url: 'https://sketchfab.com/3d-models/low-poly-kiwi-run-c76188eb5b954ef3b88293ab21b9093d', license: 'CC BY 4.0', licenseUrl: CC_BY } },
  // Cats: walk about, sprint now and then, sit, and nap (cats.js moves their skeletons).
  { id: 'cat-black', name: 'Black Cat', kind: 'animal', rig: 'black', reach: 0.23, height: 0.3, shadow: true, note: 'Walks about, sprints now and then, sits and naps · 25 cm at the shoulder', file: './models/cat_black.glb', thumb: './models/cat_black.png',
    credit: { title: 'An Animated Cat', author: 'Evil_Katz', url: 'https://sketchfab.com/3d-models/an-animated-cat-aec25699660043a29595f9572149d1e8', license: 'CC BY 4.0', licenseUrl: CC_BY } },
  { id: 'cat-bicolor', name: 'Ginger and White Cat', kind: 'animal', rig: 'bicolor', reach: 0.23, height: 0.3, shadow: true, note: 'Walks about, sprints now and then, sits and naps · 25 cm at the shoulder', file: './models/cat_bicolor.glb', thumb: './models/cat_bicolor.png',
    credit: { title: 'Bicolor Cat', author: 'kenchoo', url: 'https://sketchfab.com/3d-models/bicolor-cat-e623a618ca344a8393d7ba4d63ec23cf', license: 'CC BY 4.0', licenseUrl: CC_BY } },
  // Rigged people. They stand where they are put, can be shot and broken apart like any figure in the model, and
  // can be handed a quest in Scene › NPCs. The same three can be walked as in Tour › Walk.
  { id: 'person-kara', name: 'Kara', kind: 'person', height: 1.70, note: 'Standing figure · 1.70 m · can be given a quest', file: './models/person_kara.glb', thumb: './models/person_kara.png',
    restricted: 'A character owned by its publisher: check your rights before you publish', credit: { title: 'Kara — Detroit: Become Human' } },
  { id: 'person-gavin', name: 'Gavin', kind: 'person', height: 1.80, note: 'Standing figure · 1.80 m · can be given a quest', file: './models/person_gavin.glb', thumb: './models/person_gavin.png',
    restricted: 'A character owned by its publisher: check your rights before you publish', credit: { title: 'Gavin Reed — Detroit: Become Human' } },
  { id: 'person-scanned', name: 'Scanned Person', kind: 'person', height: 1.78, note: 'Standing figure · 1.78 m · can be given a quest', file: './models/person_scan.glb', thumb: './models/person_scan.png',
    credit: { title: 'Human 3D model scanned with iPhone X' } },
  { id: 'person-nathan', name: 'Nathan', kind: 'person', height: 1.84, note: 'Standing figure · 1.84 m · can be given a quest', file: './models/person_nathan.glb', thumb: './models/person_nathan.png',
    restricted: 'A stock figure licensed from its publisher: check your rights before you publish', credit: { title: 'Nathan — Renderpeople' } },
  { id: 'kiwi', name: 'Kiwi', kind: 'animal', height: 0.42, note: 'Wanders and probes the ground near where you put it · 42 cm', file: './models/bird_kiwi.glb', thumb: './models/bird_kiwi.png',
    credit: { title: 'Low Poly Kiwi Run', author: 'naomimoore', url: 'https://sketchfab.com/3d-models/low-poly-kiwi-run-c76188eb5b954ef3b88293ab21b9093d', license: 'CC BY 4.0', licenseUrl: CC_BY } },
];
// Furniture, plants, lamps and electronics (Scene › Objects › Household).
LIBRARY.push(...HOUSEHOLD);
// A low-poly fleet for car parks and roads (Scene › Objects › Vehicles).
LIBRARY.push(...TRAFFIC);
// Trees and potted plants (Scene › Objects › Plants).
LIBRARY.push(...PLANTS);
// Fires, built in code rather than loaded (Scene › Objects › Household › Fire).
LIBRARY.push(...FIRES);
const ASSET = new Map(LIBRARY.map((a) => [a.id, a]));

// ---------- Models you upload yourself ----------
// A model dropped in here joins the library for this visit: it is placed, moved, turned and resized like any
// other object, and it goes into a GLB export of the scene. The file itself is held in memory rather than saved,
// so uploading it again is needed after a reload.
let userN = 0;
export function addUserAsset(name, buffer) {
  const clean = String(name || 'Model').replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 48) || 'Model';
  const asset = { id: `user-${++userN}`, name: clean, kind: 'user', user: true, buffer,
    note: `Your model · ${(buffer.byteLength / 1048576).toFixed(1)} MB` };
  LIBRARY.push(asset); ASSET.set(asset.id, asset);
  return asset;
}
export function removeUserAsset(id) {
  const a = ASSET.get(id); if (!a || !a.user) return;
  ASSET.delete(id);
  const i = LIBRARY.indexOf(a); if (i >= 0) LIBRARY.splice(i, 1);
}
const DROP = 0.9; // metres it falls when dropped in

// Model files load as .glb where the host serves them, otherwise from a base64 text copy (.glb.txt).
// onProgress(fraction) is called while downloading, when the size is known.
export async function fetchGLB(url, onProgress) {
  let buf = null;
  const read = async (r) => {
    const total = +r.headers.get('content-length') || 0;
    if (!onProgress || !total || !r.body) return r.arrayBuffer();
    const rd = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(Math.min(1, got / total)); }
    const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out.buffer;
  };
  try { const r = await fetch(url); if (r.ok) buf = await read(r); } catch (e) { /* try the text copy */ }
  if (!buf || buf.byteLength < 12 || new Uint32Array(buf.slice(0, 4))[0] !== 0x46546c67) { // 'glTF'
    const r = await fetch(url + '.txt'); if (!r.ok) throw new Error('Model file not found: ' + url);
    const bin = atob(new TextDecoder().decode(await read(r)).trim()), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    buf = u8.buffer;
  }
  return buf;
}

// Library models carry Draco-compressed geometry, which a bare GLTFLoader cannot read: it throws rather than
// returning a model, and the object simply never appears. One loader is kept for the whole library, with the
// decoder attached, and it falls back to the pure-JS decoder where WebAssembly is blocked - the same two
// steps the main model's loader takes, for the same reason.
let libLoader = null, libDraco = null;
function makeDraco(type) {
  const d = new DRACOLoader(); d.setDecoderPath('./draco/');
  if (type) d.setDecoderConfig({ type });
  return d;
}
export async function parseGLB(buf) {
  if (!libLoader) { libDraco = makeDraco(); libLoader = new GLTFLoader().setDRACOLoader(libDraco); }
  try { return await libLoader.parseAsync(buf, ''); }
  catch (err) {
    if (!/draco/i.test(String((err && (err.message || err)) || ''))) throw err;
    libDraco.dispose(); libDraco = makeDraco('js'); libLoader.setDRACOLoader(libDraco);
    return await libLoader.parseAsync(buf, '');
  }
}

// A copy of a template: skinned models need their skeleton copied with them.
// A copy of a library template. Anything built on a skeleton has to go through SkeletonUtils: a plain clone
// copies the meshes but leaves them bound to the original's bones, so the copy is drawn wherever the template's
// skeleton stands rather than where it was put - metres from the drop, with its own bounding box (which takes no
// account of skinning) still reading the right spot, so nothing but the picture shows it. Models downloaded from
// the asset sites often carry an armature they make no use of, a vehicle as readily as an animal, so what decides
// this is whether the template holds a skinned mesh, never what kind of thing it is.
const copyOf = (tpl) => (tpl.userData.skinned ? cloneSkinned(tpl) : tpl.clone(true));
const anySkinned = (o) => { let yes = false; o.traverse((n) => { if (n.isSkinnedMesh) yes = true; }); return yes; };
// An animal: life size, standing on its feet at the origin, inside a 'mover' that birds.js walks about. Its
// animation clips are kept on the library entry. An unseen box around it takes the clicks that select it.
function animalTemplate(asset, g, root) {
  const scene = g.scene, rig = asset.rig && RIGS[asset.rig];
  if (rig) scene.rotation.y = rig.face; // a cat faces +Z like the rest
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene, true), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  // A cat is sized by its front leg (its file may have it sitting); other animals by their height.
  const k = rig ? asset.reach / frontReach(scene, rig) : asset.height / size.y;
  scene.position.set(-c.x, -box.min.y, -c.z).multiplyScalar(k); scene.scale.multiplyScalar(k); scene.name = 'body';
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = asset.height > 1 || !!asset.shadow; o.receiveShadow = true; o.frustumCulled = false; o.userData.noAO = true;
    for (const m of [].concat(o.material)) { m.userData.noEdit = true; if (m.map) m.map.anisotropy = 4; }
  });
  const mover = new THREE.Group(); mover.name = 'mover'; mover.add(scene);
  const pick = new THREE.Mesh(new THREE.BoxGeometry(rig ? asset.reach * 1.1 : size.x * k * 1.3, asset.height, rig ? asset.reach * 2.6 : size.z * k * 1.1), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  pick.name = '__pick'; pick.position.y = asset.height / 2; pick.castShadow = false; pick.userData.noCollide = true; pick.userData.noAO = true; pick.material.userData.noEdit = true;
  mover.add(pick); root.add(mover);
  asset.clips = g.animations;
  root.userData.skinned = true; root.userData.pickBox = true; root.userData.size = size.multiplyScalar(k);
  return root;
}

// A rigged figure. Its file already stands at the origin with its feet on the ground, so it is left exactly where
// it is; a plain box stands in for picking it, because a skinned figure's own bounds follow its rest pose rather
// than wherever the animation has put its arms.
function personTemplate(asset, g, root) {
  const scene = g.scene;
  root.add(scene);
  scene.name = 'body';
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; o.userData.noAO = true;
    for (const m of [].concat(o.material)) { m.userData.noEdit = true; if (m.map) m.map.anisotropy = 4; }
  });
  const size = new THREE.Vector3(0.62, asset.height, 0.42);
  const pick = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  pick.name = '__pick'; pick.position.y = asset.height / 2; pick.castShadow = false;
  pick.userData.noCollide = true; pick.userData.noAO = true; pick.material.userData.noEdit = true;
  root.add(pick);
  root.userData.skinned = true; root.userData.pickBox = true; root.userData.size = size;
  return root;
}

export class Props extends EventTarget {
  constructor(viewer, walk) {
    super();
    this.v = viewer; this.walk = walk;
    this.items = []; this.templates = new Map(); this.uid = 0; this.placing = null; this.selected = null;
    viewer.addEventListener('model', () => this.onModel());
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
  }
  get damage() { return this.walk.damage; }

  // ---------- Library ----------
  template(asset) {
    // Some things are cheaper to build than to download. A library entry that names a builder is made here
    // and now, and skips the loader entirely.
    if (asset.build && !this.templates.has(asset.id)) {
      const root = new THREE.Group();
      root.name = asset.name;
      root.add(buildFireObject(asset.build));
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      root.userData.size = box.getSize(new THREE.Vector3());
      root.userData.hasFire = true;
      this.templates.set(asset.id, Promise.resolve(root));
    }
    if (!this.templates.has(asset.id)) {
      const p = (asset.buffer ? Promise.resolve(asset.buffer) : fetchGLB(asset.file)).then((buf) => parseGLB(buf)).then((g) => {
        const scene = g.scene, root = new THREE.Group();
        root.name = asset.name;
        if (asset.kind === 'animal' || asset.kind === 'mount') return animalTemplate(asset, g, root);
        if (asset.kind === 'person') return personTemplate(asset, g, root);
        root.add(scene);
        scene.updateMatrixWorld(true);
        let box = new THREE.Box3().setFromObject(scene);
        // A model of your own may have been saved in millimetres or in another program's units, which would drop
        // it into the scene a thousand times too big to see around. Only plainly impossible sizes are corrected,
        // and the size handles still set it exactly afterwards.
        if (asset.user) {
          const m = Math.max(...box.getSize(new THREE.Vector3()).toArray());
          const k = m > 400 ? 0.001 : m > 90 ? 0.01 : m > 0 && m < 0.02 ? 1000 : 1;
          if (k !== 1) {
            scene.scale.multiplyScalar(k); scene.updateMatrixWorld(true);
            box = new THREE.Box3().setFromObject(scene);
            asset.rescaled = k;
          }
        }
        const c = box.getCenter(new THREE.Vector3());
        scene.position.set(-c.x, -box.min.y, -c.z); // stands on its base, centred
        root.traverse((o) => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const glass = mats.some((m) => m.userData?.glass);
          o.castShadow = !glass; o.receiveShadow = true;
          for (const m of mats) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) if (m[k]) m[k].anisotropy = textureSharpness(this.v.renderer);
        });
        root.userData.size = box.getSize(new THREE.Vector3());
        return root;
      });
      // Whatever the kind, a template holding a skinned mesh has to be copied through SkeletonUtils (see copyOf).
      const q = p.then((root) => { if (root && !root.userData.skinned && anySkinned(root)) root.userData.skinned = true; return root; });
      q.catch(() => this.templates.delete(asset.id));
      this.templates.set(asset.id, q);
    }
    return this.templates.get(asset.id);
  }
  instance(tpl) {
    const node = copyOf(tpl);
    if (tpl.userData?.hasFire) prepFireInstance(node);
    // Collision rays use a bounds tree on the shared geometry (rebuilt if a model change disposed it).
    node.traverse((o) => {
      // An animal or a figure is picked by the box around it, and walked through; a skinned mesh with no such box
      // (a vehicle that came rigged, say) keeps its own rays, or it could neither be clicked nor stood on.
      if (o.isSkinnedMesh && tpl.userData?.pickBox) { o.raycast = () => {}; return; }
      if (o.isMesh && !o.geometry.boundsTree) { try { o.geometry.computeBoundsTree(); } catch (e) { /* not indexable */ } }
    });
    return node;
  }

  // ---------- Placed objects ----------
  // size: a number (the same all ways) or a Vector3 (width, height, depth).
  setWorld(node, p, yaw, size = 1) {
    const parent = this.v.model; parent.updateWorldMatrix(true, false);
    const S = size.isVector3 ? size : new THREE.Vector3(size, size, size);
    const W = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromAxisAngle(UP, yaw), S);
    new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(W).decompose(node.position, node.quaternion, node.scale);
    node.updateMatrixWorld(true);
  }
  // Where an object sits on the model, and back again. three's worldToLocal reads matrixWorld as it stands
  // without refreshing it, so a conversion made just after the model has been moved - fitted, levelled,
  // re-centred - is measured against the matrix from before the move. The object is then stored at a spot
  // that is wrong by exactly how far the model shifted, and it reappears there: metres away from where it
  // was dropped, with nothing in the drop itself at fault. Both directions refresh first.
  // updateWorldMatrix(true, false) refreshes this node and the ones above it and stops there: forcing the whole
  // model subtree would walk every part of the building, and an object in mid-air asks for its place every frame.
  toLocal(p) { const m = this.v.model; m.updateWorldMatrix(true, false); return m.worldToLocal(p); }
  worldPos(item) { const m = this.v.model; m.updateWorldMatrix(true, false); return m.localToWorld(item.local.clone()); }
  // Vehicles and the ridable kiwi keep their real size (driving and riding are tuned to it); the rest can be resized.
  sizable(item) { return !!item && !['car', 'mount'].includes(item.asset.kind); }
  // An object's scale: its size times its proportions (width, height, depth).
  scaleOf(item) { return item.shape.clone().multiplyScalar(item.size); }
  async add(assetId, p, yaw, { drop = false, size = 1, shape = null, lift = 0 } = {}) {
    const asset = ASSET.get(assetId); if (!asset || !this.v.model) return null;
    const tpl = await this.template(asset), model = this.v.model;
    if (!model || model !== this.v.model) return null; // the model changed while this loaded
    const node = this.instance(tpl);
    node.name = asset.name; node.userData.prop = asset.id;
    const fixed = ['car', 'mount'].includes(asset.kind);
    // size and shape: its scale; lift: how far it stands above the surface under it.
    const item = { uid: ++this.uid, asset, node, yaw, size: fixed ? 1 : size, shape: new THREE.Vector3(1, 1, 1).fromArray(!fixed && Array.isArray(shape) ? shape : [1, 1, 1]), lift: +lift || 0, local: this.toLocal(p.clone()) };
    model.add(node);
    this.items.push(item);
    this.v.applySection();
    if (drop) { item.fall = { y: p.y + DROP, vy: 0, floor: p.y, bounced: false }; this.setWorld(node, p.clone().setY(p.y + DROP), yaw, this.scaleOf(item)); }
    else { this.setWorld(node, p, yaw, this.scaleOf(item)); this.settle(item); }
    this.changed();
    return item;
  }
  // In place: a breakable vehicle (cars), counted in the bounds and shadows, and known to walking people.
  settle(item) {
    item.fall = null;
    this.setWorld(item.node, this.worldPos(item), item.yaw, this.scaleOf(item));
    if (item.asset.kind === 'car' || item.asset.kind === 'person') this.tag(item);
    this.refreshScene();
    if (item.car) this.walk.people?.evict(item.car.ob);
  }
  tag(item) {
    const D = this.damage, id = 1000 + item.uid, node = item.node;
    // A person stands in the model as a figure of its own: it can be shot at and broken like any figure, and it
    // turns up in Scene › NPCs, where it can be given a quest. Figures are otherwise found by name when the model
    // is read, and an object placed afterwards would be missed.
    if (item.asset.kind === 'person') { item.fig = D.addFigure([node], id, 'person'); if (item.fig) D.changed(); return; }
    node.userData.dmgCarRoot = id; node.traverse((o) => { if (o.isMesh) o.userData.dmgCar = id; });
    item.car = D.addCar([node], id);
  }
  untag(item) {
    const D = this.damage;
    if (item.fig) { D.figures = D.figures.filter((f) => f !== item.fig); for (const m of item.fig.meshes) D.figOf.delete(m); item.fig = null; D.changed(); }
    if (item.car) { D.restoreCar(item.car); D.untag(item.car); }
    delete item.node.userData.dmgCarRoot;
    item.node.traverse((o) => { delete o.userData.dmgCar; });
    item.car = null;
  }
  refreshScene() {
    this.v.computeBounds();
    this.walk.people?.refreshStatics();
    this.v.shadowsDirty(); this.v.requestRender(3);
  }
  // The car you are driving: out of it first.
  leave(item) { if (item && this.walk.drive?.car?.item === item) this.walk.drive.getOut(true); }
  remove(item) {
    if (!item) return;
    this.leave(item);
    this.untag(item);
    item.node.parent?.remove(item.node);
    this.items = this.items.filter((i) => i !== item);
    if (this.selected === item) this.select(null);
    this.refreshScene();
    this.changed();
  }
  turn(item, d) {
    if (!item || item.fall) return;
    this.leave(item);
    this.untag(item);
    item.yaw = THREE.MathUtils.euclideanModulo(item.yaw + d, Math.PI * 2);
    this.settle(item);
    if (this.selected === item) this.outline(item);
    this.changed();
  }
  // Resize to s times its real size (0.1–10), standing where it stands.
  resize(item, s) {
    if (!this.sizable(item) || item.fall) return;
    item.size = THREE.MathUtils.clamp(+s || 1, 0.1, 10);
    this.settle(item);
    if (this.selected === item) this.outline(item);
    this.changed();
  }
  // Moved, turned or resized by hand (the gizmo or a drag): read back where it now is and settle it there.
  // floor: it was slid sideways, so it stands on what is under it at its lift; vertical: it was raised or
  // lowered, so its lift is read back; uniform: resized all ways, so its proportions stay.
  adopt(item, { floor = false, vertical = false, uniform = false } = {}) {
    const node = item.node; node.updateMatrixWorld(true);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    node.matrixWorld.decompose(p, q, s);
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    item.yaw = THREE.MathUtils.euclideanModulo(e.y, Math.PI * 2);
    if (this.sizable(item)) {
      if (uniform) item.size = THREE.MathUtils.clamp(s.x / item.shape.x, 0.1, 10);
      else item.shape.set(s.x, s.y, s.z).divideScalar(item.size).clampScalar(0.1, 10);
    }
    if (vertical) { const f = this.floorUnder(item, p); item.lift = f === null ? 0 : Math.round((p.y - f) * 1000) / 1000; }
    else if (floor) { const f = this.floorUnder(item, p.clone().setY(p.y - item.lift)); if (f !== null) p.y = f + item.lift; }
    item.local = this.toLocal(p);
    this.settle(item);
    if (this.selected === item) this.outline(item);
    this.changed();
  }
  // Raise or lower it to h metres above the surface it stands on.
  setLift(item, h) {
    if (!item || item.fall) return;
    h = THREE.MathUtils.clamp(+h || 0, -5, 50);
    const p = this.worldPos(item); p.y += h - item.lift; item.lift = h;
    item.local = this.toLocal(p);
    this.settle(item); if (this.selected === item) this.outline(item); this.changed();
  }
  // Its proportions as width, height, depth (each 0.1–10 of the real ones).
  reshape(item, shape) {
    if (!this.sizable(item) || item.fall) return;
    item.shape.fromArray(shape).clampScalar(0.1, 10);
    this.settle(item); if (this.selected === item) this.outline(item); this.changed();
  }
  // Picks and collision rays pass through an object while it is being moved.
  ghostly(item, on) {
    item.node.traverse((o) => {
      if (!o.isMesh) return;
      if (on) { if (!o.userData.__ray) { o.userData.__ray = o.raycast; o.raycast = () => {}; } }
      else if (o.userData.__ray) { o.raycast = o.userData.__ray; delete o.userData.__ray; }
    });
  }
  // The surface under an object at p, looking from a little above where it stands (so it steps onto a rug but not
  // up onto a table).
  floorUnder(item, p) {
    this.ghostly(item, true);
    const h = this.v.rayHit(p.clone().setY(p.y + 0.4), DOWN, 60);
    this.ghostly(item, false);
    return h ? h.point.y : null;
  }
  // Dragging the object itself: it follows the surface under the pointer, keeping where it was grabbed.
  grab(item, x, y) {
    if (!item || item.fall) return false;
    this.ghostly(item, true);
    const s = this.spotAt(x, y);
    if (!s) { this.ghostly(item, false); return false; }
    this.leave(item); this.untag(item);
    const base = this.worldPos(item);
    this.dragging = { item, off: base.sub(s).setY(0) };
    return true;
  }
  drag(x, y) {
    const D = this.dragging; if (!D) return;
    const s = this.spotAt(x, y); if (!s) return;
    const p = s.add(D.off), f = this.v.rayHit(p.clone().setY(s.y + 0.4), DOWN, 60);
    if (f) p.y = f.point.y;
    p.y += D.item.lift;
    D.item.local = this.toLocal(p.clone());
    this.setWorld(D.item.node, p, D.item.yaw, this.scaleOf(D.item));
    this.v.shadowsDirty(true); this.v.requestRender();
  }
  drop() {
    const D = this.dragging; if (!D) return null;
    this.dragging = null; this.ghostly(D.item, false);
    this.settle(D.item); this.outline(D.item); this.changed();
    return D.item;
  }
  clear() { for (const it of [...this.items]) this.remove(it); }
  select(item) {
    this.selected = item;
    this.outline(item);
    this.dispatchEvent(new Event('select'));
  }
  outline(item) {
    const o = this.v.outline;
    o.selectedObjects = item ? [item.node.getObjectByName('body') || item.node] : []; o.enabled = !!item; // an animal: its body, not its pick box
    this.v.requestRender();
  }
  itemOf(obj) { for (let o = obj; o; o = o.parent) { const it = this.items.find((i) => i.node === o); if (it) return it; } return null; }

  // ---------- Saving ----------
  toJSON() { return this.items.map((i) => ({ a: i.asset.id, p: i.local.toArray().map((x) => +x.toFixed(4)), yaw: +i.yaw.toFixed(4), ...(i.size !== 1 ? { s: +i.size.toFixed(3) } : {}), ...(i.shape.x !== 1 || i.shape.y !== 1 || i.shape.z !== 1 ? { sh: i.shape.toArray().map((x) => +x.toFixed(3)) } : {}), ...(i.lift ? { h: +i.lift.toFixed(3) } : {}) })); }
  async restore(list) {
    this.cancel(); this.select(null);
    for (const it of [...this.items]) this.remove(it);
    const model = this.v.model;
    for (const r of list || []) {
      if (!ASSET.has(r.a) || !Array.isArray(r.p) || this.v.model !== model) continue;
      try { model.updateWorldMatrix(true, false); await this.add(r.a, model.localToWorld(new THREE.Vector3().fromArray(r.p)), +r.yaw || 0, { size: +r.s || 1, shape: r.sh, lift: +r.h || 0 }); } catch (e) { console.warn('Could not restore', r.a, e); }
    }
  }
  changed() { this.dispatchEvent(new Event('change')); }
  onModel() {
    this.cancel();
    const model = this.v.model;
    const mine = this.items.filter((i) => i.node.parent === model);
    if (mine.length !== this.items.length) { this.items = mine; this.select(null); } // a new model: its predecessor's objects went with it
    // The same model rescaled or turned upright: keep each object's spot on the model, at its real size. The damage
    // system has just re-read the vehicles from their tags, so they are tagged afresh.
    for (const it of this.items) {
      it.car = this.damage.cars.find((c) => c.nodes[0] === it.node) || null;
      this.untag(it);
      if (it.fall) it.fall = null;
      this.settle(it);
    }
    if (this.items.length) this.changed();
  }

  // ---------- Placing ----------
  async begin(assetId, item = null) {
    this.cancel();
    const asset = ASSET.get(assetId); if (!asset || !this.v.model) return false;
    const token = (this.token = {});
    let tpl;
    try { tpl = await this.template(asset); } catch (e) { console.error(e); return false; }
    if (this.token !== token) return false;
    // A see-through copy that follows the pointer.
    const ghost = copyOf(tpl), mats = new Map();
    ghost.traverse((o) => {
      if (!o.isMesh) return;
      const conv = (m) => {
        if (!mats.has(m)) { const g = m.clone(); g.transparent = true; g.opacity = Math.min(m.opacity, 0.6); g.depthWrite = false; g.userData = {}; mats.set(m, g); }
        return mats.get(m);
      };
      o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
      o.castShadow = false; o.receiveShadow = false; o.userData.noAO = true; o.raycast = () => {};
    });
    ghost.name = '__ghost'; ghost.userData.noAO = true; ghost.visible = false;
    this.v.scene.add(ghost);
    if (item) { this.leave(item); this.untag(item); item.node.visible = false; this.v.shadowsDirty(); }
    // Side on to the view by default, so the whole length shows.
    const cam = this.v.camera.getWorldDirection(new THREE.Vector3());
    const yaw = item ? item.yaw : THREE.MathUtils.euclideanModulo(Math.atan2(cam.x, cam.z) + Math.PI / 2, Math.PI * 2);
    this.placing = { asset, ghost, mats: [...mats.values()], yaw, item, p: null };
    this.dispatchEvent(new Event('placing'));
    return true;
  }
  // Where the pointer points: a floor, or the floor below a wall or object it points at, or open ground.
  spotAt(x, y) {
    const v = this.v, hit = v.pick(x, y);
    if (hit) {
      const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : UP.clone();
      if (n.y > 0.65) return hit.point.clone();
      const from = hit.point.clone().addScaledVector(n.y < -0.3 ? DOWN : n, 0.3).add(new THREE.Vector3(0, 0.05, 0));
      const f = v.rayHit(from, DOWN, 60);
      return f ? f.point.clone() : null;
    }
    // Nothing under the pointer: fall back to open ground at the site's level. The further the ray travels
    // before it gets there the less it means - at a shallow angle a pixel's worth of pointer movement is tens
    // of metres on the ground - so this stops within reach of the building instead of hundreds of metres out,
    // where an object would be dropped somewhere the person never meant and could not see it land.
    v.applyVerticals();
    const rc = new THREE.Raycaster(); rc.setFromCamera(v.ndc(x, y), v.camera);
    const g = Math.min(v.bounds?.min.y ?? 0, 0), d = rc.ray.direction;
    if (d.y > -0.12) return null;                 // too shallow to say where it would land
    const t = (g - rc.ray.origin.y) / d.y;
    if (!(t > 0)) return null;
    const p = rc.ray.at(t, new THREE.Vector3());
    const b = v.bounds;
    if (b) {
      // Within the building's own footprint, plus as much again around it.
      const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
      const reach = Math.max(25, Math.max(s.x, s.z));
      if (Math.hypot(p.x - c.x, p.z - c.z) > reach) return null;
    } else if (t > 120) return null;
    return p;
  }
  hover(x, y) {
    const P = this.placing; if (!P) return;
    const p = this.spotAt(x, y);
    P.p = p; P.ghost.visible = !!p;
    if (p) { P.ghost.position.copy(p); P.ghost.rotation.set(0, P.yaw, 0); if (P.item) P.ghost.scale.copy(this.scaleOf(P.item)); else P.ghost.scale.setScalar(1); if (P.item?.lift) P.ghost.position.y += P.item.lift; }
    this.v.requestRender();
  }
  rotate(d) {
    const P = this.placing; if (!P) return;
    P.yaw = THREE.MathUtils.euclideanModulo(P.yaw + d, Math.PI * 2);
    P.ghost.rotation.set(0, P.yaw, 0); this.v.requestRender();
  }
  // Drops it where the copy stands. Returns the placed (or moved) object, or null when there is nowhere to put it.
  async commit() {
    const P = this.placing; if (!P || !P.p) return null;
    const { asset, item, yaw } = P, p = P.p.clone();
    if (item) p.y += item.lift; // a raised object keeps its height above what it lands on
    this.end();
    let it = item;
    if (item) {
      item.node.visible = true; item.yaw = yaw; item.local = this.toLocal(p.clone());
      item.fall = { y: p.y + DROP * 0.5, vy: 0, floor: p.y, bounced: false };
      this.setWorld(item.node, p.clone().setY(p.y + DROP * 0.5), yaw, this.scaleOf(item));
      this.changed();
    } else it = await this.add(asset.id, p, yaw, { drop: true });
    if (it) this.select(it);
    return it;
  }
  cancel() {
    const P = this.placing; this.token = null;
    if (!P) return;
    if (P.item) { P.item.node.visible = true; this.settle(P.item); }
    this.end();
  }
  end() {
    const P = this.placing; if (!P) return;
    this.placing = null;
    P.ghost.parent?.remove(P.ghost);
    for (const m of P.mats) m.dispose();
    this.v.requestRender();
    this.dispatchEvent(new Event('placing'));
  }

  // ---------- The drop ----------
  update(dt) {
    if (!dt) return;
    let moving = false;
    // A fire never settles, so while one is in the scene the viewer has to keep drawing.
    let burning = false;
    const px = pixelScale(this.v.camera, this.v.renderer.domElement.height || 800);
    for (const it of this.items) if (it.asset.build) { tickFire(it.node, dt, px); burning = true; }
    if (burning !== this.wasBurning) { this.wasBurning = burning; this.v.setAnimating('fire', burning); }
    if (burning) this.v.requestRender();
    for (const it of this.items) {
      const f = it.fall; if (!f) continue;
      moving = true;
      const h = Math.min(dt, 0.1); f.vy -= 9.81 * h; f.y += f.vy * h;
      if (f.y <= f.floor) {
        const p = this.worldPos(it);
        if (!f.bounced && f.vy < -1.5) {
          // Lands with a bump, a thud and a little dust, then settles.
          const k = Math.min(1, -f.vy / 9);
          f.bounced = true; f.y = f.floor; f.vy = -f.vy * 0.2;
          try { this.walk.sound?.ensure(); this.walk.sound?.crash(p, 0.25 * k); } catch (e) { /* no sound */ }
          this.walk.combat?.dust.emit(p.clone().add(new THREE.Vector3(0, 0.05, 0)), UP, 30, { speed: 1.8, spread: 1, color: [0.62, 0.6, 0.56, 0.5], life: 0.9, gravity: 0.6 });
        } else { this.settle(it); this.changed(); continue; }
      }
      this.setWorld(it.node, this.worldPos(it).setY(f.y), it.yaw, this.scaleOf(it));
    }
    if (moving) { this.v.shadowsDirty(true); this.v.requestRender(); }
  }
}
