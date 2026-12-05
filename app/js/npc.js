// NPCs: people figures in the model that hand out quests. Each one carries a gold "!" above its head (a "?" once
// its quest is accepted). In walk mode, right-click one within talking distance to open its quest dialogue.
// NPCs are chosen and written in Scene › NPCs; they are saved with the model's settings (S.npcs) and matched to
// figures by name and position.
import * as THREE from 'three';

export const TALK = 6; // metres: how close you need to be to talk
// Names as people read them: model files often carry underscores for spaces ("Woman_in_heel_-_FU_-_535").
export const clean = (n) => String(n || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
export const label = (n) => clean(n).replace(/\s*-\s*FU\b.*$/, '').trim();

// A canvas-drawn mark: a gold "!" (drawn as shapes, so it looks the same whatever fonts are installed) or a
// silver "?".
function markTexture(ch, fill) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const shape = () => {
    g.beginPath();
    if (ch === '!') {
      g.moveTo(46, 12); g.lineTo(82, 12); g.lineTo(74, 82); g.lineTo(54, 82); g.closePath(); // tapered bar
      g.moveTo(76, 104); g.arc(64, 104, 12, 0, Math.PI * 2);                                  // dot
    } else {
      g.arc(64, 44, 26, Math.PI * 1.05, Math.PI * 0.35); g.lineTo(70, 66); g.lineTo(70, 82); g.lineTo(56, 82); g.lineTo(56, 60); g.lineTo(73, 48);
      g.arc(64, 44, 12, Math.PI * 0.35, Math.PI * 1.05, true); g.closePath();
      g.moveTo(75, 104); g.arc(63, 104, 12, 0, Math.PI * 2);
    }
  };
  g.lineJoin = 'round';
  g.shadowColor = ch === '!' ? 'rgba(255, 200, 60, 0.95)' : 'rgba(255, 255, 255, 0.6)'; g.shadowBlur = 20;
  shape(); g.lineWidth = 14; g.strokeStyle = '#3a2600'; g.stroke();
  g.shadowBlur = 0; g.fillStyle = fill; g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class NPCs extends EventTarget {
  constructor(viewer, damage, people) {
    super();
    this.v = viewer; this.damage = damage; this.people = people; this.marks = new Map(); this.t = 0;
    this.tex = { quest: markTexture('!', '#ffcf3a'), active: markTexture('?', '#d8dde3'), done: markTexture('\u2713', '#6ddf8f') };
    this.group = new THREE.Group(); this.group.name = '__npcs'; viewer.scene.add(this.group);
    damage.addEventListener('change', () => this.sync());
    people.addEventListener?.('change', () => this.sync());
    viewer.addEventListener('model', () => this.sync());
    viewer.addEventListener('beforeRender', (e) => this.update(e.detail.dt)); // the marks bob only while frames are drawn anyway
  }
  get list() { const S = this.v.S; if (!Array.isArray(S.npcs)) S.npcs = []; return S.npcs; }
  // The people figures in the model (not animals).
  figures() { return this.damage.figures.filter((f) => f.kind !== 'animal'); }
  keyOf(f) { const l = this.v.model ? this.v.model.worldToLocal(f.c.clone()) : f.c; return `${f.name}@${l.x.toFixed(1)},${l.z.toFixed(1)}`; }
  // The saved record for a figure: by exact key, else by name when that name is unique among the figures.
  recordOf(f) {
    const k = this.keyOf(f), L = this.list;
    const exact = L.find((r) => r.key === k); if (exact) return exact;
    // A record written by hand (key = the start of the figure's name), or one whose figure has moved: by name,
    // when only one figure has that name.
    const base = (r) => clean(r.key.split('@')[0]).toLowerCase(), nm = (x) => clean(x.name).toLowerCase();
    const fits = (x, r) => nm(x) === base(r) || (!r.key.includes('@') && nm(x).startsWith(base(r)));
    const r = L.find((x) => fits(f, x));
    return r && this.figures().filter((x) => fits(x, r)).length === 1 ? r : null;
  }
  setNPC(f, on) {
    const r = this.recordOf(f);
    // Each person who hands out work is given one of the jobs in the book, chosen by how many are already
    // handing one out, so a building with five figures offers five different jobs rather than five of the same.
    if (on && !r) this.list.push({ key: this.keyOf(f), name: label(f.name) || 'Stranger', questId: null, accepted: false });
    if (!on && r) this.list.splice(this.list.indexOf(r), 1);
    this.sync(); this.changed();
  }
  changed() { this.dispatchEvent(new Event('change')); }

  // ---------- Marks ----------
  sync() {
    const want = new Map();
    for (const f of this.figures()) { const r = this.recordOf(f); if (r) want.set(f, r); }
    for (const [f, m] of this.marks) if (!want.has(f)) { this.group.remove(m.sprite); m.sprite.material.dispose(); this.marks.delete(f); }
    for (const [f, r] of want) {
      let m = this.marks.get(f);
      if (!m) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.quest, transparent: true, depthWrite: false, fog: false }));
        sprite.renderOrder = 20; sprite.userData.noAO = true; sprite.raycast = () => {};
        this.group.add(sprite); m = { sprite, phase: Math.random() * 6 }; this.marks.set(f, m);
      }
      m.rec = r;
      m.sprite.material.map = r.done ? this.tex.done : r.ready ? this.tex.quest : r.accepted ? this.tex.active : this.tex.quest;
      m.sprite.material.needsUpdate = true;
    }
    this.v.requestRender();
  }
  // Where a figure stands now and how tall it is (its walking copy if it walks).
  where(f, out = new THREE.Vector3()) {
    if (f.walker && !f.walker.dead) { f.walker.group.getWorldPosition(out); return { p: out, h: f.walker.h || f.h }; }
    out.set(f.c.x, f.base, f.c.z); return { p: out, h: f.h };
  }
  alive(f) { return f.walker ? !f.walker.dead && f.walker.group.visible : f.state === 'ok' && f.nodes.every((n) => this.v.visibleChain(n)); }
  update(dt) {
    if (!this.marks.size) return;
    this.t += dt;
    for (const [f, m] of this.marks) {
      const { p, h } = this.where(f), s = m.sprite;
      s.visible = this.alive(f) && !this.v.clipped(p.clone().setY(p.y + h), null);
      const bob = Math.sin(this.t * 2.2 + m.phase) * 0.06, size = THREE.MathUtils.clamp(h * 0.24, 0.3, 0.55);
      s.position.set(p.x, p.y + h + 0.32 + size / 2 + bob, p.z); s.scale.set(size, size, 1);
    }
  }

  // ---------- Talking ----------
  // The NPC under the screen point (cx, cy), if any: the figure's outline on screen, a little enlarged, or its mark.
  at(cx, cy) {
    const r = this.v.renderer.domElement.getBoundingClientRect(); let best = null;
    for (const [f, m] of this.marks) {
      if (!m.sprite.visible) continue;
      const { p, h } = this.where(f), foot = this.v.project(p.clone()), top = this.v.project(m.sprite.position.clone().setY(m.sprite.position.y + m.sprite.scale.y / 2));
      if (foot.behind || top.behind) continue;
      const x = cx - r.left, y = cy - r.top, half = Math.max(18, Math.abs(foot.y - top.y) * 0.22);
      if (x < Math.min(foot.x, top.x) - half || x > Math.max(foot.x, top.x) + half || y < top.y - 10 || y > foot.y + 10) continue;
      const d = this.v.camera.position.distanceTo(p);
      if (!best || d < best.d) best = { f, rec: m.rec, d, p: p.clone() };
    }
    return best;
  }
  accept(rec) { rec.accepted = true; this.sync(); this.changed(); }
  finish(rec) { rec.accepted = false; rec.done = true; this.sync(); this.changed(); }
}
