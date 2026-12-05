// Floor levels: horizontal planes the user places in the model, one per storey. The floor plan (minimap) shows
// the level the walker or the camera is on, cut a little above that level's floor. This module finds likely
// floors in a model and draws the planes in the 3D view while they are being edited.
import * as THREE from 'three';

const DOWN = new THREE.Vector3(0, -1, 0);

export class Levels {
  constructor(viewer) {
    this.v = viewer;
    this.group = new THREE.Group(); this.group.name = '__levels'; this.group.visible = false;
    viewer.scene.add(this.group);
    this.fill = new THREE.MeshBasicMaterial({ color: 0x0a84ff, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.fillOn = new THREE.MeshBasicMaterial({ color: 0x0a84ff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.cutFill = new THREE.MeshBasicMaterial({ color: 0xff9f0a, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.line = new THREE.LineBasicMaterial({ color: 0x0a84ff, transparent: true, opacity: 0.9, fog: false });
    this.cutLine = new THREE.LineBasicMaterial({ color: 0xff9f0a, transparent: true, opacity: 0.9, fog: false });
    this.quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.edge = new THREE.BufferGeometry().setFromPoints([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, z]) => new THREE.Vector3(x, 0, z)));
  }

  get list() { const p = this.v.S.plan || (this.v.S.plan = { levels: [] }); if (!Array.isArray(p.levels)) p.levels = []; return p.levels; }
  sort() { this.list.sort((a, b) => a.y - b.y); }

  // Show the level planes in the view (null hides them). The level being edited is stronger, and shows where
  // its plan is cut (orange).
  show(levels, active = -1) {
    const g = this.group, b = this.v.bounds;
    for (const c of [...g.children]) g.remove(c);
    g.visible = !!(levels && levels.length && b);
    if (g.visible) {
      // Each plane covers what stands on that level (walls, furniture), not the whole site.
      const boxes = []; const tmp = new THREE.Box3();
      this.v.model.traverse((o) => { if (o.isMesh && !o.userData.isGround && !o.userData.landscape && this.v.visibleChain(o)) boxes.push(tmp.setFromObject(o).clone()); });
      const extent = (L) => {
        const e = new THREE.Box3(), top = L.y + (L.cut ?? 1.2);
        for (const bx of boxes) if (bx.min.y <= top && bx.max.y >= L.y + 0.4) e.union(bx);
        return e.isEmpty() ? b : e;
      };
      const plane = (e, y, fill, line) => {
        const w = e.max.x - e.min.x + 0.6, d = e.max.z - e.min.z + 0.6;
        const m = new THREE.Mesh(this.quad, fill); m.position.set((e.min.x + e.max.x) / 2, y, (e.min.z + e.max.z) / 2); m.scale.set(w, 1, d); m.renderOrder = 20; m.raycast = () => {};
        m.userData.noSection = true; m.userData.noAO = true; m.name = '__level';
        const l = new THREE.LineLoop(this.edge, line); l.position.copy(m.position); l.scale.copy(m.scale); l.renderOrder = 21; l.raycast = () => {}; l.name = '__levelEdge';
        g.add(m, l);
      };
      levels.forEach((L, i) => {
        const e = extent(L);
        plane(e, L.y + 0.01, i === active ? this.fillOn : this.fill, this.line);
        if (i === active) plane(e, L.y + (L.cut ?? 1.2), this.cutFill, this.cutLine);
      });
    }
    this.v.requestRender();
  }

  // Find the storeys: rays dropped through the building on a grid; every upward-facing surface with headroom
  // above it and something overhead counts towards a floor at that height. Returns heights, lowest first.
  detect() {
    const v = this.v, b = v.bounds; if (!b || !v.model) return [];
    const N = 34, top = b.max.y + 1, depth = top - b.min.y + 1;
    const BIN = 0.05, bins = new Map(), o = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
    let cols = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x = b.min.x + ((i + 0.5) / N) * (b.max.x - b.min.x), z = b.min.z + ((j + 0.5) / N) * (b.max.z - b.min.z);
      let y = top, above = null, hits = 0;
      for (let k = 0; k < 16; k++) {
        const h = v.rayHit(o.set(x, y, z), DOWN, depth);
        if (!h) break;
        hits++;
        const ob = h.object, up = h.face ? n.copy(h.face.normal).applyMatrix3(nm.getNormalMatrix(ob.matrixWorld)).normalize().y : 0;
        const site = ob.userData.isGround || ob.userData.landscape || ob.userData.prop;
        // A floor: faces up, is under something (a ceiling or roof), and has room to stand.
        if (up > 0.7 && above !== null && above - h.point.y >= 1.9 && !site) {
          const key = Math.round(h.point.y / BIN); bins.set(key, (bins.get(key) || 0) + 1);
        }
        above = h.point.y; // whatever was hit is what hangs over the next surface down
        y = h.point.y - 0.03;
        if (y < b.min.y - 0.5) break;
      }
      if (hits > 1) cols++;
    }
    if (!bins.size) return [];
    // Peaks: a height counts with its close neighbours; keep the strongest, then others at least 1.8 m away.
    const score = (k) => (bins.get(k) || 0) + (bins.get(k - 1) || 0) + (bins.get(k + 1) || 0);
    const cand = [...bins.keys()].map((k) => ({ k, s: score(k) })).sort((a, c) => c.s - a.s);
    const need = Math.max(5, cols * 0.04), out = [];
    for (const c of cand) {
      if (c.s < need) break;
      if (out.every((p) => Math.abs(p.k - c.k) * BIN >= 1.8)) out.push(c);
    }
    return out.map((c) => +(c.k * BIN).toFixed(2)).sort((a, c) => a - c);
  }

  // Names for a set of heights: the one nearest the site's ground is the ground floor.
  static names(ys, ground = 0) {
    let g = 0; ys.forEach((y, i) => { if (Math.abs(y - ground) < Math.abs(ys[g] - ground)) g = i; });
    return ys.map((y, i) => (i === g ? 'Ground floor' : i > g ? `Level ${i - g}` : i === g - 1 ? 'Basement' : `Basement ${g - i}`));
  }
}
