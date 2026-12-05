// Dimensions: point-to-point measuring with on-screen labels in metres.
// While measuring, a marker follows the pointer and lies flat on the surface under it (a tinted disc with a dot
// at its centre), so it is clear which face a dimension starts and ends on. Near a corner of that face it snaps to
// the corner (the ring turns solid). After the first click a line follows the pointer with the running length.
// Every finished dimension keeps a marker at each end, on its surface. Dimensions can be hidden and shown.
import * as THREE from 'three';

const ACCENT = 0x36b0f5, SNAP = 0xffb020;
const SNAP_PX = 12;   // a corner this close on screen is snapped to
const MARK_PX = 13;   // marker radius on screen

export class Measure extends EventTarget {
  constructor(viewer, layer) {
    super();
    this.v = viewer; this.layer = layer; this.segs = []; this.pending = null; this.active = false; this.shown = true;
    this.lineMat = new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true });
    this.dashMat = new THREE.LineDashedMaterial({ color: ACCENT, depthTest: false, transparent: true, dashSize: 0.1, gapSize: 0.06 });
    const mat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.mats = { patch: mat(ACCENT, 0.22), ring: mat(ACCENT, 1), dot: mat(0xffffff, 1), core: mat(ACCENT, 1), snapRing: mat(SNAP, 1), snapCore: mat(SNAP, 1) };
    this.geo = { patch: new THREE.CircleGeometry(1, 32), ring: new THREE.RingGeometry(0.86, 1, 32), dot: new THREE.CircleGeometry(0.34, 20), core: new THREE.CircleGeometry(0.22, 20) };
    this.group = new THREE.Group(); this.group.name = 'dimensions'; viewer.helpers.add(this.group);
    this.hover = this.marker(); this.hover.visible = false; this.group.add(this.hover);
    this.rubber = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), this.dashMat);
    this.rubber.renderOrder = 998; this.rubber.visible = false; this.rubber.frustumCulled = false; this.group.add(this.rubber);
    this.live = document.createElement('div'); this.live.className = 'm-label m-live'; this.live.hidden = true; layer.appendChild(this.live);
    viewer.addEventListener('frame', () => this.position());
  }

  // ---------- Markers ----------
  // A marker lies in the surface's plane: a tinted disc, a ring and a dot. Its size is kept constant on screen.
  marker() {
    const g = new THREE.Group(), add = (geo, m, z, ro) => { const x = new THREE.Mesh(geo, m); x.position.z = z; x.renderOrder = ro; x.raycast = () => {}; g.add(x); return x; };
    g.userData.parts = { patch: add(this.geo.patch, this.mats.patch, 0, 996), ring: add(this.geo.ring, this.mats.ring, 0.001, 997), dot: add(this.geo.dot, this.mats.dot, 0.002, 998), core: add(this.geo.core, this.mats.core, 0.003, 999) };
    g.raycast = () => {};
    return g;
  }
  setMarker(m, p, n, snapped = false) {
    m.position.copy(p).addScaledVector(n, 0.002);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    const P = m.userData.parts; P.ring.material = snapped ? this.mats.snapRing : this.mats.ring; P.core.material = snapped ? this.mats.snapCore : this.mats.core;
    m.userData.p = p.clone(); m.userData.n = n.clone();
    this.scaleMarker(m); // sized at once, so it never shows at full size for a frame
  }
  scaleMarker(m) {
    const cam = this.v.camera, d = cam.position.distanceTo(m.position);
    const px = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * d) / (this.v.renderer.domElement.clientHeight || 800); // metres per pixel there
    m.scale.setScalar(Math.max(1e-4, px * MARK_PX));
  }

  // ---------- Where the pointer is ----------
  // The point under the pointer, the surface's normal (facing the camera), and a snap to the nearest corner of
  // the face when it is close on screen.
  spot(hit, clientX, clientY) {
    if (!hit) return null;
    const o = hit.object, M = o.matrixWorld.clone();
    if (o.isInstancedMesh && hit.instanceId !== undefined) { const I = new THREE.Matrix4(); o.getMatrixAt(hit.instanceId, I); M.multiply(I); }
    const n = hit.face ? hit.face.normal.clone().transformDirection(M) : new THREE.Vector3(0, 1, 0);
    if (n.dot(this.v.camera.position.clone().sub(hit.point)) < 0) n.negate();
    let p = hit.point.clone(), snapped = false;
    const pos = o.geometry?.attributes?.position;
    if (hit.face && pos && !o.isSkinnedMesh) {
      // Only corners of the face that are really beside the point being measured. On a surface seen edge on -
      // a floor towards the far wall, a long roof plane - a corner metres away still lands within a few pixels
      // of the pointer, and snapping to it quietly moves the measurement somewhere the user never pointed. A
      // corner genuinely that close on screen is also close in space, so the jump is capped at what those
      // pixels are worth at this distance.
      const cam = this.v.camera, H = this.v.renderer.domElement.clientHeight || 800;
      const mpp = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.position.distanceTo(hit.point)) / H;
      const reach = SNAP_PX * mpp * 2.5;
      let best = SNAP_PX;
      for (const i of [hit.face.a, hit.face.b, hit.face.c]) {
        const c = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(M), s = this.v.project(c);
        const d = Math.hypot(s.x - clientX, s.y - clientY);
        if (!s.behind && d < best && c.distanceTo(hit.point) < reach) { best = d; p = c; snapped = true; }
      }
    }
    return { p, n, snapped };
  }
  // Pointer moved while measuring: the marker follows it on the surface; after a first click, so does the line.
  move(hit, clientX, clientY) {
    if (!this.active) return;
    const s = this.spot(hit, clientX, clientY);
    this.hover.visible = !!s && this.shown;
    this.v.renderer.domElement.classList.toggle('m-on', this.hover.visible); // the marker is the cursor
    if (s) this.setMarker(this.hover, s.p, s.n, s.snapped);
    this.rubber.visible = !!(s && this.pending) && this.shown;
    if (s && this.pending) {
      const a = this.pending.a, attr = this.rubber.geometry.attributes.position;
      attr.setXYZ(0, a.x, a.y, a.z); attr.setXYZ(1, s.p.x, s.p.y, s.p.z); attr.needsUpdate = true;
      this.rubber.geometry.computeBoundingSphere(); this.rubber.computeLineDistances();
      this.live.innerHTML = this.text(a, s.p); this.liveAt = a.clone().lerp(s.p, 0.5);
    }
    this.live.hidden = !this.rubber.visible;
    this.v.requestRender();
  }
  leave() { this.v.renderer.domElement.classList.remove('m-on'); this.hover.visible = false; this.rubber.visible = false; this.live.hidden = true; this.v.requestRender(); }

  // ---------- Dimensions ----------
  text(a, b) {
    const dist = a.distanceTo(b), dy = Math.abs(b.y - a.y);
    return `<b>${dist < 1 ? (dist * 1000).toFixed(0) + ' mm' : dist.toFixed(2) + ' m'}</b>${dy > 0.05 && dy < dist * 0.98 ? `<span>Δh ${dy.toFixed(2)} m</span>` : ''}`;
  }
  click(hit, clientX, clientY) {
    const s = this.spot(hit, clientX, clientY); if (!s) return;
    if (!this.shown) this.setShown(true); // measuring with dimensions hidden would be measuring blind
    if (!this.pending) {
      const m = this.marker(); this.setMarker(m, s.p, s.n, s.snapped); this.group.add(m);
      this.pending = { a: s.p.clone(), mark: m }; this.v.requestRender(); return;
    }
    const a = this.pending.a, b = s.p;
    if (a.distanceTo(b) < 1e-4) return; // the same point twice
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), this.lineMat); line.renderOrder = 998; line.raycast = () => {};
    const end = this.marker(); this.setMarker(end, b, s.n, s.snapped);
    this.group.add(line, end);
    const label = document.createElement('div'); label.className = 'm-label'; label.innerHTML = this.text(a, b); label.hidden = !this.shown;
    this.layer.appendChild(label);
    this.segs.push({ a, b: b.clone(), line, marks: [this.pending.mark, end], label });
    this.pending = null; this.rubber.visible = false; this.live.hidden = true;
    this.changed(); this.v.requestRender();
  }
  // Esc while a dimension is half drawn drops its start; Backspace removes the last finished one.
  cancelPending() { if (!this.pending) return false; this.group.remove(this.pending.mark); this.pending = null; this.rubber.visible = false; this.live.hidden = true; this.v.requestRender(); return true; }
  undo() {
    if (this.cancelPending()) return;
    const s = this.segs.pop(); if (!s) return;
    this.group.remove(s.line, ...s.marks); s.line.geometry.dispose(); s.label.remove();
    this.changed(); this.v.requestRender();
  }
  clear() {
    for (const s of this.segs) { this.group.remove(s.line, ...s.marks); s.line.geometry.dispose(); s.label.remove(); }
    this.cancelPending();
    this.segs = []; this.changed(); this.v.requestRender();
  }
  get count() { return this.segs.length; }

  // ---------- Showing ----------
  enable(on) {
    this.active = on;
    if (!on) { this.cancelPending(); this.leave(); }
    this.v.requestRender();
  }
  setShown(on) {
    this.shown = on;
    for (const s of this.segs) { s.line.visible = on; s.marks.forEach((m) => (m.visible = on)); s.label.hidden = !on; }
    if (this.pending) this.pending.mark.visible = on;
    if (!on) this.leave();
    this.changed(); this.v.requestRender();
  }
  changed() { this.dispatchEvent(new Event('change')); }
  position() {
    for (const s of this.segs) {
      s.marks.forEach((m) => this.scaleMarker(m));
      if (!this.shown) continue;
      const p = this.v.project(s.a.clone().lerp(s.b, 0.5));
      s.label.style.transform = `translate(${p.x}px, ${p.y}px)`;
      s.label.hidden = p.behind;
    }
    if (this.pending) this.scaleMarker(this.pending.mark);
    if (this.hover.visible) this.scaleMarker(this.hover);
    if (this.rubber.visible && this.liveAt) {
      const p = this.v.project(this.liveAt);
      this.live.style.transform = `translate(${p.x}px, ${p.y}px)`; this.live.hidden = p.behind;
      this.dashMat.dashSize = this.v.camera.position.distanceTo(this.liveAt) * 0.012; this.dashMat.gapSize = this.dashMat.dashSize * 0.6;
    }
  }
}
