// Model import: glTF/GLB (Draco, KTX2, Meshopt), IFC, FBX, OBJ+MTL, DAE, STL, PLY, and .zip bundles of any of these.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
import { toStandard } from './materials.js';

export const MODEL_EXT = ['glb', 'gltf', 'ifc', 'fbx', 'obj', 'dae', 'stl', 'ply', 'zip'];
const PRIORITY = ['glb', 'gltf', 'ifc', 'fbx', 'obj', 'dae', 'stl', 'ply'];

let draco, ktx2;
const ext = (n) => n.split('.').pop().toLowerCase();
const base = (n) => decodeURIComponent(n).replace(/\\/g, '/').split('/').pop().split('?')[0].toLowerCase();

export async function loadFiles(fileList, renderer, onProgress = () => {}) {
  // Expand zips into a flat name → Blob map.
  const files = new Map();
  for (const f of fileList) {
    if (ext(f.name) === 'zip') {
      onProgress('Unpacking archive', 0.1);
      const data = unzipSync(new Uint8Array(await f.arrayBuffer()));
      for (const [path, bytes] of Object.entries(data)) {
        if (path.endsWith('/') || path.includes('__MACOSX')) continue;
        files.set(base(path), { name: path.split('/').pop(), blob: new Blob([bytes]), path });
      }
    } else files.set(base(f.name), { name: f.name, blob: f, path: f.name });
  }
  let main = null;
  for (const p of PRIORITY) { for (const v of files.values()) if (ext(v.name) === p) { main = v; break; } if (main) break; }
  if (!main) throw new Error('No supported model found. Drop a .glb, .gltf, .ifc, .fbx, .obj, .dae, .stl or .ply file, or a .zip that contains one.');

  const urls = new Map();
  const urlFor = (k) => { if (!urls.has(k)) urls.set(k, URL.createObjectURL(files.get(k).blob)); return urls.get(k); };
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    const k = base(url);
    if (files.has(k)) return urlFor(k);
    return url;
  });
  let pending = 0, settle = null;
  manager.onStart = () => { pending = 1; };
  manager.onProgress = (u, l, t) => { pending = t - l; onProgress('Loading textures', 0.5 + 0.4 * (l / Math.max(1, t))); };
  manager.onLoad = () => { pending = 0; settle && settle(); };
  manager.onError = (u) => console.warn('Missing file referenced by model:', u);

  const type = ext(main.name);
  onProgress('Reading ' + main.name, 0.3);
  const buf = await main.blob.arrayBuffer();
  onProgress('Parsing geometry', 0.45);
  let object, animations = [];

  try {
    if (type === 'glb' || type === 'gltf') {
      const loader = new GLTFLoader(manager);
      if (!draco) { draco = new DRACOLoader(); draco.setDecoderPath('./draco/'); }
      if (!ktx2) { ktx2 = new KTX2Loader(); ktx2.setTranscoderPath('./basis/'); ktx2.detectSupport(renderer); }
      loader.setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
      let gltf;
      try { gltf = await new Promise((res, rej) => loader.parse(buf, '', res, rej)); }
      catch (err) {
        if (!/draco/i.test(String(err && (err.message || err)))) throw err;
        // WebAssembly may be blocked; fall back to the pure-JS Draco decoder.
        draco.dispose(); draco = new DRACOLoader(); draco.setDecoderPath('./draco/'); draco.setDecoderConfig({ type: 'js' });
        loader.setDRACOLoader(draco);
        gltf = await new Promise((res, rej) => loader.parse(buf, '', res, rej));
      }
      object = gltf.scene || gltf.scenes[0]; animations = gltf.animations || [];
    } else if (type === 'ifc') {
      const { loadIFC } = await import('./ifc.js'); // the IFC reader is large: fetched on first use
      object = await loadIFC(buf, main.name, onProgress);
    } else if (type === 'fbx') {
      object = new FBXLoader(manager).parse(buf, '');
      animations = object.animations || [];
    } else if (type === 'obj') {
      const text = new TextDecoder().decode(buf);
      const objLoader = new OBJLoader(manager);
      const mtlName = (text.match(/^mtllib\s+(.+)$/m) || [])[1];
      const mtlKey = mtlName ? base(mtlName.trim()) : [...files.keys()].find((k) => k.endsWith('.mtl'));
      if (mtlKey && files.has(mtlKey)) {
        const mtl = new MTLLoader(manager).parse(await files.get(mtlKey).blob.text(), '');
        mtl.preload(); objLoader.setMaterials(mtl);
      }
      object = objLoader.parse(text);
    } else if (type === 'dae') {
      const r = new ColladaLoader(manager).parse(new TextDecoder().decode(buf), '');
      object = r.scene; animations = r.scene.animations || [];
    } else if (type === 'stl' || type === 'ply') {
      const geo = (type === 'stl' ? new STLLoader() : new PLYLoader()).parse(buf);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.7, vertexColors: !!geo.attributes.color, name: 'Default' });
      object = new THREE.Mesh(geo, mat); object.name = main.name;
    }
  } catch (e) {
    console.error(e);
    throw new Error(type === 'ifc' ? `${main.name} could not be read as IFC (${e.message || e}).` : `${main.name} could not be parsed (${e.message || e}). If it references other files, drop them together or as a .zip.`);
  }

  // Wait briefly for async textures queued by the manager.
  if (pending > 0) await new Promise((res) => { settle = res; setTimeout(res, 8000); });

  // PBR-ify legacy materials.
  const swap = new Map();
  object.traverse((o) => {
    if (!o.isMesh) return;
    const conv = (m) => { if (!m) return m; if (!swap.has(m)) swap.set(m, toStandard(m)); return swap.get(m); };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
  for (const [a, b] of swap) if (a !== b) a.dispose();

  // Guess units from overall size.
  // Ignore huge flat site planes when sizing; flag them as ground.
  object.updateMatrixWorld(true);
  const boxes = [], v = new THREE.Vector3();
  object.traverse((o) => { if (o.isMesh) { const bb = new THREE.Box3().setFromObject(o, true); if (!bb.isEmpty()) { bb.getSize(v); boxes.push({ o, bb, mx: Math.max(v.x, v.y, v.z), mn: Math.min(v.x, v.y, v.z) }); } } });
  const med = boxes.map((b) => b.mx).sort((a, b) => a - b)[boxes.length >> 1] || 1;
  const box = new THREE.Box3();
  for (const b of boxes) {
    if (b.o.userData.isGround || (boxes.length > 3 && b.mx > 25 * med && b.mn < 0.01 * b.mx)) { b.o.userData.isGround = true; continue; }
    box.union(b.bb);
  }
  if (box.isEmpty()) box.setFromObject(object, true);
  const size = box.getSize(new THREE.Vector3());
  const maxD = Math.max(size.x, size.y, size.z);
  let unit = 1;
  if (type === 'ifc') unit = 1; // already converted to metres
  else if (maxD > 3000) unit = 0.001; else if (maxD > 400) unit = 0.01;
  const upZ = type === 'stl' || type === 'ply';
  setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 30000);
  return { object, animations, name: main.name.replace(/\.[^.]+$/, ''), format: type.toUpperCase(), unit, upZ, file: main.name };
}
