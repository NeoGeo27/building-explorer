// IFC import: reads an .ifc file (IFC2x3, IFC4, IFC4x3) with web-ifc and builds the model from it.
// Elements are grouped by storey; within a storey, everything of one kind in one colour and material becomes one
// mesh ("Walls", "Slabs", "Windows"), so a large building stays light to draw. Colours come from the file;
// materials are named after the element kind and, where the file gives a single one, its IFC material, which is
// what the automatic finishes go by. Spaces and openings are left out. Lengths arrive in metres, Y up.
// The reader (js/vendor/web-ifc, MPL-2.0) is only downloaded when an IFC file is opened.
import * as THREE from 'three';

let engine = null;
async function ready() {
  if (!engine) {
    engine = (async () => {
      const W = await import('./vendor/web-ifc/web-ifc-api.js');
      const api = new W.IfcAPI();
      api.SetWasmPath(new URL('./vendor/web-ifc/', import.meta.url).href, true);
      await api.Init(undefined, true); // single thread: works without cross-origin isolation
      return { W, api };
    })();
    engine.catch(() => { engine = null; });
  }
  return engine;
}

const SKIP = /^Ifc(Space|SpatialZone|OpeningElement|OpeningStandardCase|VirtualElement|Grid|Annotation|ExternalSpatialElement)$/i;
const LABEL = [
  [/^IfcWall/, 'Walls'], [/^IfcCurtainWall/, 'Curtain walls'], [/^IfcSlab/, 'Slabs'], [/^IfcRoof/, 'Roofs'], [/^IfcWindow/, 'Windows'], [/^IfcDoor/, 'Doors'],
  [/^IfcStair/, 'Stairs'], [/^IfcRamp/, 'Ramps'], [/^IfcRailing/, 'Railings'], [/^IfcColumn/, 'Columns'], [/^IfcBeam/, 'Beams'], [/^IfcMember/, 'Framing'],
  [/^IfcPlate/, 'Panels'], [/^IfcCovering/, 'Coverings'], [/^IfcFooting|^IfcPile/, 'Foundations'], [/^IfcFurni|^IfcSystemFurniture/, 'Furniture'],
  [/^IfcSanitary/, 'Sanitary'], [/^IfcLightFixture|^IfcLamp/, 'Lights'], [/^IfcSite|^IfcGeographicElement/, 'Site'], [/^IfcBuildingElementProxy/, 'Objects'],
  [/^IfcFlow|^IfcDistribution|^IfcPipe|^IfcDuct|^IfcCable|^IfcEnergy/, 'Services'],
];
const labelOf = (name) => { for (const [re, l] of LABEL) if (re.test(name)) return l; return name.replace(/^Ifc/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^(.)(.*)$/, (m, a, b) => a + b.toLowerCase()); };
const singular = (l) => (l === 'Furniture' || l === 'Sanitary' || l === 'Site' || l === 'Framing' || l === 'Services' ? l : l.replace(/s$/, ''));
const text = (v) => (v && typeof v.value === 'string' ? v.value.trim() : '');
const ref = (v) => (v && typeof v.value === 'number' ? v.value : null);

export async function loadIFC(buf, fileName, onProgress = () => {}) {
  onProgress('Starting the IFC reader', 0.35);
  const { W, api } = await ready();
  onProgress('Reading the IFC model', 0.45);
  await new Promise((r) => setTimeout(r, 30)); // let the message show before the long step
  const id = api.OpenModel(new Uint8Array(buf), { COORDINATE_TO_ORIGIN: true });
  if (id < 0) throw new Error('not a readable IFC file');
  try {
    const each = (type, f) => { let v; try { v = api.GetLineIDsWithType(id, type, true); } catch (e) { return; } for (let i = 0, n = v.size(); i < n; i++) { try { f(api.GetLine(id, v.get(i))); } catch (e) { /* a broken line: skip it */ } } };
    const typeName = new Map();
    const nameOfType = (eid) => { const t = api.GetLineType(id, eid); if (!typeName.has(t)) typeName.set(t, api.GetNameFromTypeCode(t) || ''); return typeName.get(t); };

    // Which storey each element is on: contained directly, or through the thing it is part of (a stair's flights,
    // a curtain wall's panels), or through a room.
    const within = new Map(), partOf = new Map();
    each(W.IFCRELCONTAINEDINSPATIALSTRUCTURE, (l) => { const s = ref(l.RelatingStructure); for (const e of l.RelatedElements || []) if (ref(e) !== null && s !== null) within.set(ref(e), s); });
    each(W.IFCRELAGGREGATES, (l) => { const p = ref(l.RelatingObject); for (const e of l.RelatedObjects || []) if (ref(e) !== null && p !== null) partOf.set(ref(e), p); });
    const storeys = new Map(); // id → { name, elevation }
    each(W.IFCBUILDINGSTOREY, (l) => storeys.set(l.expressID, { name: text(l.Name) || text(l.LongName) || 'Storey', elevation: typeof l.Elevation?.value === 'number' ? l.Elevation.value : 0 }));
    const storeyOf = (eid) => {
      for (let i = 0, e = eid; i < 12 && e !== undefined && e !== null; i++) {
        if (storeys.has(e)) return e;
        e = within.has(e) ? within.get(e) : partOf.get(e);
      }
      return 0;
    };

    // The material the file names for an element, when it names exactly one.
    const matOf = new Map(), matName = new Map();
    const namesIn = (o, out, depth = 0) => {
      if (!o || typeof o !== 'object' || depth > 6) return;
      if (Array.isArray(o)) { for (const x of o) namesIn(x, out, depth + 1); return; }
      if (o.type === W.IFCMATERIAL) { const n = text(o.Name); if (n) out.add(n); return; }
      for (const k in o) if (k !== 'expressID' && k !== 'type') namesIn(o[k], out, depth + 1);
    };
    each(W.IFCRELASSOCIATESMATERIAL, (l) => {
      const m = ref(l.RelatingMaterial); if (m === null) return;
      if (!matName.has(m)) { const out = new Set(); try { namesIn(api.GetLine(id, m, true), out); } catch (e) { /* unnamed */ } matName.set(m, out.size === 1 ? [...out][0] : ''); }
      const n = matName.get(m);
      if (n) for (const e of l.RelatedObjects || []) if (ref(e) !== null) matOf.set(ref(e), n);
    });

    // Geometry, gathered into one bucket per storey, kind, material and colour.
    const buckets = new Map(), M = new THREE.Matrix4(), N = new THREE.Matrix3(), p = new THREE.Vector3();
    let tris = 0, elements = 0;
    api.StreamAllMeshes(id, (mesh) => {
      const cls = nameOfType(mesh.expressID);
      if (SKIP.test(cls)) return;
      const label = labelOf(cls), storey = storeyOf(mesh.expressID), named = matOf.get(mesh.expressID) || '';
      const G = mesh.geometries; let any = false;
      for (let i = 0, n = G.size(); i < n; i++) {
        const pg = G.get(i), c = pg.color, geo = api.GetGeometry(id, pg.geometryExpressID);
        const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize()), ix = api.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize());
        if (v.length && ix.length) {
          const key = storey + '|' + label + '|' + named + '|' + [c.x, c.y, c.z, c.w].map((x) => Math.round(x * 255)).join(',');
          let b = buckets.get(key);
          if (!b) buckets.set(key, (b = { storey, label, named, color: c, pos: [], nrm: [], idx: [], count: 0 }));
          M.fromArray(pg.flatTransformation); N.getNormalMatrix(M);
          const flip = M.determinant() < 0, nv = v.length / 6, P = new Float32Array(nv * 3), Nn = new Float32Array(nv * 3);
          for (let k = 0; k < nv; k++) {
            p.set(v[k * 6], v[k * 6 + 1], v[k * 6 + 2]).applyMatrix4(M); P[k * 3] = p.x; P[k * 3 + 1] = p.y; P[k * 3 + 2] = p.z;
            p.set(v[k * 6 + 3], v[k * 6 + 4], v[k * 6 + 5]).applyMatrix3(N).normalize(); Nn[k * 3] = p.x; Nn[k * 3 + 1] = p.y; Nn[k * 3 + 2] = p.z;
          }
          const I = new Uint32Array(ix.length);
          for (let k = 0; k < ix.length; k += 3) { I[k] = ix[k] + b.count; I[k + 1] = ix[k + (flip ? 2 : 1)] + b.count; I[k + 2] = ix[k + (flip ? 1 : 2)] + b.count; }
          b.pos.push(P); b.nrm.push(Nn); b.idx.push(I); b.count += nv; tris += ix.length / 3; any = true;
        }
        geo.delete();
      }
      if (any) elements++;
    });
    if (!buckets.size) throw new Error('it has no 3D geometry');

    onProgress('Building the model', 0.48);
    const join = (parts, T) => { let n = 0; for (const a of parts) n += a.length; const out = new T(n); let o = 0; for (const a of parts) { out.set(a, o); o += a.length; } return out; };
    const root = new THREE.Group(); root.name = fileName.replace(/\.[^.]+$/, '');
    const groups = new Map(), mats = new Map();
    const order = [...storeys.entries()].sort((a, b) => a[1].elevation - b[1].elevation);
    const groupFor = (sid) => {
      if (!groups.has(sid)) { const g = new THREE.Group(); g.name = sid ? storeys.get(sid).name : (storeys.size ? 'Site and other' : 'Model'); if (sid) g.userData.ifcElevation = storeys.get(sid).elevation; groups.set(sid, g); }
      return groups.get(sid);
    };
    for (const [sid] of order) groupFor(sid);
    for (const b of buckets.values()) {
      const c = b.color, glass = c.w < 0.999;
      const mk = b.label + '|' + b.named + '|' + [c.x, c.y, c.z, c.w].map((x) => Math.round(x * 255)).join(',');
      let m = mats.get(mk);
      if (!m) {
        const base = singular(b.label);
        m = new THREE.MeshStandardMaterial({ name: (b.named ? `${b.named} (${base.toLowerCase()})` : base) + (glass && !/glass|glaz/i.test(b.named) ? ' glass' : ''), roughness: glass ? 0.1 : 0.8, metalness: 0, transparent: glass, opacity: glass ? Math.max(0.15, c.w) : 1, side: THREE.DoubleSide });
        m.color.setRGB(c.x, c.y, c.z, THREE.SRGBColorSpace);
        mats.set(mk, m);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(join(b.pos, Float32Array), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(join(b.nrm, Float32Array), 3));
      g.setIndex(new THREE.BufferAttribute(join(b.idx, Uint32Array), 1));
      const mesh = new THREE.Mesh(g, m); mesh.name = b.label; mesh.userData.ifcClass = b.label;
      groupFor(b.storey).add(mesh);
    }
    for (const g of groups.values()) if (g.children.length) root.add(g);
    // Same-named materials (one kind in several colours) get a number, so each can be told apart in Materials.
    const seen = new Map();
    for (const m of mats.values()) { const n = (seen.get(m.name) || 0) + 1; seen.set(m.name, n); if (n > 1) m.name += ' ' + n; }
    root.userData.ifc = { schema: api.GetModelSchema(id), elements, triangles: tris, storeys: order.map(([, s]) => s.name) };
    return root;
  } finally { try { api.CloseModel(id); } catch (e) { /* already closed */ } }
}
