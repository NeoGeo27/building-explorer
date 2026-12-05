// Annotation hotspots: numbered markers pinned to surfaces, each with a saved camera view.
import * as THREE from 'three';

let uid = 1;

// Hotspot colours are the brand dots from the 3Dbuildings.ai logo (CSS tokens --dot-*). Ink is the number colour on the pin.
export const HS_COLORS = [
  { id: 'sky', name: 'Sky', ink: '#03263c' },
  { id: 'amber', name: 'Amber', ink: '#2b1d00' },
  { id: 'teal', name: 'Teal', ink: '#05302c' },
  { id: 'coral', name: 'Coral', ink: '#3a0b0d' },
  { id: 'violet', name: 'Violet', ink: '#ffffff' },
];
export const defaultColor = (type) => (type === 'interior' ? 'amber' : 'sky');
export function paintHotspot(el, color) {
  const c = HS_COLORS.find((x) => x.id === color) || HS_COLORS[0];
  el.style.setProperty('--hs', `var(--dot-${c.id})`);
  el.style.setProperty('--hs-ink', c.ink);
}
export class Hotspots extends EventTarget {
  constructor(viewer, layer, card) {
    super();
    this.v = viewer; this.layer = layer; this.card = card;
    this.list = []; this.active = -1; this.visible = true; this.lastOcc = 0;
    this.editing = -1; // the pin that can be dragged to a new place (double-click a pin, or Move pin in the panel)
    this.flyOnClick = true;
    this.narrow = window.matchMedia('(max-width: 680px)');
    viewer.addEventListener('frame', () => this.position());
    viewer.addEventListener('resize', () => this.position());
    card.querySelector('[data-hs="prev"]').addEventListener('click', () => this.step(-1));
    card.querySelector('[data-hs="next"]').addEventListener('click', () => this.step(1));
    card.querySelector('[data-hs="close"]').addEventListener('click', () => this.deselect());
  }

  set(list) {
    this.list = list.map((h) => ({ id: uid++, type: 'exterior', body: '', ...h, color: h.color || defaultColor(h.type), point: [...h.point], view: h.view ? { ...h.view } : this.v.getView() }));
    this.active = -1; this.render(); this.card.hidden = true;
    this.emit();
  }
  toJSON() { return this.list.map(({ id, ...h }) => h); }
  emit() { this.dispatchEvent(new Event('change')); }

  add(point, normal) {
    const p = new THREE.Vector3().fromArray(point);
    if (normal) p.addScaledVector(new THREE.Vector3().fromArray(normal), 0.02);
    const probe = p.clone(); if (normal) probe.addScaledVector(new THREE.Vector3().fromArray(normal), 0.25);
    const interior = this.v.isInterior(probe);
    const h = { id: uid++, title: `Hotspot ${this.list.length + 1}`, body: '', type: interior ? 'interior' : 'exterior', color: defaultColor(interior ? 'interior' : 'exterior'), point: p.toArray().map((x) => +x.toFixed(3)), view: this.v.getView() };
    this.list.push(h); this.render();
    this.select(this.list.length - 1, false);
    this.emit();
    return h;
  }
  remove(i) { this.stopEdit(); this.list.splice(i, 1); if (this.active >= this.list.length) this.active = this.list.length - 1; this.render(); this.deselect(); this.emit(); }
  move(i, d) { const j = i + d; if (j < 0 || j >= this.list.length) return; if (this.editing === i) this.editing = j; else if (this.editing === j) this.editing = i; [this.list[i], this.list[j]] = [this.list[j], this.list[i]]; this.render(); this.emit(); }
  patch(i, data, silent = false) {
    const h = this.list[i];
    // Changing type carries the colour along unless the user picked a custom one.
    if (data.type && !data.color && h.color === defaultColor(h.type)) data.color = defaultColor(data.type);
    Object.assign(h, data);
    if (h.el) { h.el.title = h.title; paintHotspot(h.el, h.color); }
    if (i === this.active) this.fillCard();
    if (silent) this.dispatchEvent(new Event('edit')); else this.emit();
  }

  render() {
    this.layer.innerHTML = '';
    this.list.forEach((h, i) => {
      const b = document.createElement('button');
      b.className = 'hs-pin' + (i === this.active ? ' is-active' : '');
      paintHotspot(b, h.color);
      b.type = 'button'; b.textContent = i + 1;
      b.setAttribute('aria-label', `Hotspot ${i + 1}: ${h.title}`);
      b.title = h.title;
      // Clicking a pin opens its description next to it; clicking the open pin again closes it. The click waits a
      // moment in case it is the first half of a double-click, which opens the pin for editing instead (and must
      // not start the camera flying). A click from the keyboard acts at once.
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.dragged) { this.dragged = false; return; }
        if (e.detail > 1) return;
        const act = () => { if (this.active === i && !this.card.hidden) this.deselect(); else this.select(i, this.editing === i ? false : this.flyOnClick); };
        clearTimeout(this.clickT);
        if (e.detail === 0 || this.editing === i) act(); else this.clickT = setTimeout(act, 240);
      });
      b.addEventListener('dblclick', (e) => { e.stopPropagation(); clearTimeout(this.clickT); this.edit(i); });
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (this.editing === i && e.button === 0) this.startDrag(i, e); });
      if (i === this.editing) b.classList.add('is-editing');
      h.el = b; this.layer.appendChild(b);
    });
    this.lastOcc = 0;
    this.position();
  }

  // Editing: the pin's details open in the Hotspots panel and the pin can be dragged over the model to move it.
  edit(i) {
    if (!this.list[i]) return;
    this.editing = i;
    this.list.forEach((h, j) => h.el?.classList.toggle('is-editing', j === i));
    this.select(i, false);
    this.dispatchEvent(new CustomEvent('editrequest', { detail: i }));
  }
  stopEdit() {
    if (this.editing < 0) return;
    this.editing = -1;
    this.list.forEach((h) => h.el?.classList.remove('is-editing'));
    this.dispatchEvent(new CustomEvent('select', { detail: this.active }));
  }
  // Drag: the pin follows the surface under the pointer (lifted 2 cm off it, as when added). Saved on release.
  startDrag(i, e) {
    const h = this.list[i], el = h.el, start = [...h.point], x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    el.setPointerCapture(e.pointerId);
    el.classList.add('is-dragging');
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      el.style.pointerEvents = 'none'; // so the pick below sees the model, not the pin
      const hit = this.v.pick(ev.clientX, ev.clientY);
      el.style.pointerEvents = '';
      if (!hit) return;
      const p = hit.point.clone();
      if (hit.face) p.addScaledVector(hit.face.normal.clone().transformDirection(hit.object.matrixWorld), 0.02);
      h.point = p.toArray().map((x) => +x.toFixed(3));
      this.lastOcc = 0; this.position(); this.v.requestRender?.();
    };
    const up = (ev) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      el.classList.remove('is-dragging');
      if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
      if (!moved) return;
      this.dragged = true; setTimeout(() => { this.dragged = false; }, 0); // swallow the click that ends the drag
      if (ev.type === 'pointercancel') { h.point = start; this.position(); return; }
      this.patch(i, { point: h.point });
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  setVisible(v) { this.visible = v; this.layer.hidden = !v; if (!v) this.card.hidden = true; }

  position() {
    if (!this.visible || !this.list.length) return;
    this.v.applyVerticals(); // camera matrices exactly as last drawn (also when called between frames)
    const now = performance.now(), doOcc = !this.v.motionMode && now - this.lastOcc > 180;
    if (doOcc) this.lastOcc = now;
    const cam = this.v.camera.position, p = new THREE.Vector3();
    for (const h of this.list) {
      if (!h.el) continue;
      p.fromArray(h.point);
      const s = this.v.project(p);
      const clipped = this.v.clipped(p);
      const off = s.behind || clipped || s.x < -20 || s.y < -20 || s.x > this.v.width + 20 || s.y > this.v.height + 20;
      // Position with the translate property so hover/active styling (scale, rings) never shifts the pin.
      h.el.style.translate = `${s.x}px ${s.y}px`;
      h.el.classList.toggle('is-off', off);
      if (doOcc && !off) {
        const dir = p.clone().sub(cam); const dist = dir.length(); dir.normalize();
        const hit = this.v.rayHit(cam, dir, dist, { skipGlass: true });
        h.el.classList.toggle('is-hidden', !!hit && hit.distance < dist - 0.08);
      }
    }
    this.placeCard();
  }

  // The description popup sits beside its pin and follows it while the camera moves. It docks in the corner
  // when the pin is off screen, and becomes a bottom sheet on narrow screens.
  placeCard() {
    const c = this.card, h = this.list[this.active];
    if (c.hidden || !h || !h.el) return;
    const dock = () => { c.classList.remove('anchored'); c.style.translate = ''; };
    if (this.narrow.matches || h.el.classList.contains('is-off')) { dock(); return; }
    this.v.applyVerticals();
    const s = this.v.project(new THREE.Vector3().fromArray(h.point));
    const W = this.v.width, H = this.v.height, w = c.offsetWidth, hh = c.offsetHeight, gap = 24, m = 12;
    if (w + 2 * m + gap > W || hh + 2 * m > H) { dock(); return; }
    let side = 'right', x = s.x + gap;
    if (x + w > W - m) { side = 'left'; x = s.x - gap - w; }
    if (x < m) { dock(); return; }
    const y = Math.min(Math.max(m, s.y - 34), H - hh - m);
    c.classList.add('anchored');
    c.dataset.side = side;
    c.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
    c.style.setProperty('--ay', `${Math.round(Math.min(Math.max(16, s.y - y), hh - 16))}px`);
  }

  select(i, fly = true) {
    if (i < 0 || i >= this.list.length) return;
    this.active = i;
    this.list.forEach((h, k) => h.el && h.el.classList.toggle('is-active', k === i));
    this.fillCard();
    this.card.hidden = !this.visible;
    this.placeCard();
    if (fly && this.list[i].view) this.v.flyTo(this.list[i].view, 1.4);
    this.dispatchEvent(new CustomEvent('select', { detail: i }));
  }
  step(d) { if (!this.list.length) return; const n = this.list.length; this.select(((this.active < 0 ? (d > 0 ? -1 : 0) : this.active) + d + n) % n); }
  deselect() { this.stopEdit(); this.active = -1; this.card.hidden = true; this.list.forEach((h) => h.el && h.el.classList.remove('is-active')); this.dispatchEvent(new CustomEvent('select', { detail: -1 })); }

  fillCard() {
    const h = this.list[this.active]; if (!h) return;
    this.card.querySelector('[data-hs="num"]').textContent = `${this.active + 1} / ${this.list.length}`;
    this.card.querySelector('[data-hs="type"]').textContent = h.type === 'interior' ? 'Interior' : 'Exterior';
    paintHotspot(this.card, h.color);
    this.card.querySelector('[data-hs="title"]').textContent = h.title;
    const body = this.card.querySelector('[data-hs="body"]');
    body.textContent = h.body || '';
    body.hidden = !h.body;
    // Uploaded pictures: the first large, the rest as a strip. Clicking one opens it full screen.
    const pics = this.card.querySelector('[data-hs="pics"]'), imgs = h.images || [];
    pics.innerHTML = ''; pics.hidden = !imgs.length; pics.dataset.n = Math.min(imgs.length, 4);
    imgs.forEach((src, k) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'hs-pic' + (k === 0 ? ' main' : ''); b.title = 'View picture';
      const im = new Image(); im.alt = `${h.title}, picture ${k + 1}`; im.src = src; im.decoding = 'async';
      im.addEventListener('load', () => this.placeCard());
      b.append(im); b.addEventListener('click', () => this.dispatchEvent(new CustomEvent('picture', { detail: { i: this.active, k } })));
      pics.append(b);
    });
    this.placeCard();
  }
}
