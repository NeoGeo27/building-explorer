// Quests: small jobs to do inside the building.
//
// An explorer can already walk, drive, open doors and place things, but nothing asks anything of the person
// doing it. A quest turns those verbs into a reason: take the job, do the thing, come back and say it is
// done. The point is not the game - it is that somebody walking a client through a model has a thread to
// follow, and that a building full of doors and cars has something to be used for.
//
// A quest is deliberately small: a title, a line of text, and one or more objectives. An objective counts
// something the app already knows how to do, so nothing here reaches into the world to make its own state:
// doors report themselves when they swing, the driver reports where a car stopped, the walker reports where
// it is. The quest log only listens and counts.
//
// Progress is kept per model with everything else the person has set up, so a half-finished job is still
// half-finished tomorrow.
import * as THREE from 'three';
import { h, icon, button, row, toast } from './ui.js';

// ---------- What an objective can ask for ----------
// Each kind says how it is measured, how it reads in the log, and which event moves it on. Adding a kind is
// adding an entry here and the one line that feeds it.
export const KINDS = {
  open:   { verb: 'Open', unit: 'opening', unitPlural: 'openings' },
  shut:   { verb: 'Close', unit: 'opening', unitPlural: 'openings' },
  catch:  { verb: 'Catch', unit: 'creature', unitPlural: 'creatures' },
  park:   { verb: 'Park', unit: 'vehicle', unitPlural: 'vehicles' },
  visit:  { verb: 'Visit', unit: 'hotspot', unitPlural: 'hotspots' },
  place:  { verb: 'Place', unit: 'object', unitPlural: 'objects' },
  walk:   { verb: 'Walk', unit: 'metre', unitPlural: 'metres' },
  photo:  { verb: 'Take', unit: 'photograph', unitPlural: 'photographs' },
};

// The quests that come with the app. They ask only for things any model can do - a door is a door in every
// building - so they work on a file the app has never seen, which the alternative (quests written against
// one particular model) would not.
export const BUILT_IN = [
  {
    id: 'q-walkthrough', title: 'Walk the building',
    brief: 'Have a look round before anything else. Open a few doors or windows on the way, and cover some ground.',
    done: 'You have been through the place and left it open to the air.',
    objectives: [
      { kind: 'walk', need: 120 },
      { kind: 'open', need: 3 },
    ],
  },
  {
    id: 'q-airing', title: 'Air the place out',
    brief: 'Every opening in the building, wide open. Then shut two again, so it does not look abandoned.',
    done: 'The building has had a thorough airing.',
    objectives: [
      { kind: 'open', need: 8 },
      { kind: 'shut', need: 2 },
    ],
  },
  {
    id: 'q-kiwi', title: 'Catch the kiwi',
    brief: 'A kiwi is loose on the site. Place one from Scene › Objects › Plants and animals if there is none about, then walk it down on foot — they run.',
    done: 'Caught, and no harm done to the bird.',
    objectives: [
      { kind: 'catch', need: 1, match: 'kiwi' },
    ],
  },
  {
    id: 'q-parking', title: 'Park the car',
    brief: 'Put a car on the site, drive it, and leave it parked within five metres of where you first dropped it.',
    done: 'Parked, straight, and close enough to call it deliberate.',
    objectives: [
      { kind: 'place', need: 1, match: 'car' },
      { kind: 'park', need: 1 },
    ],
  },
  {
    id: 'q-tour', title: 'Show it to somebody',
    brief: 'Visit three hotspots and take a photograph. The sort of round you would walk a client through.',
    done: 'A round worth repeating with somebody beside you.',
    objectives: [
      { kind: 'visit', need: 3 },
      { kind: 'photo', need: 1 },
    ],
  },
];

const clone = (q) => JSON.parse(JSON.stringify(q));

export class Quests extends EventTarget {
  constructor(app) {
    super();
    this.app = app;                        // { viewer, walk, drive, openings, hotspots, props, birds }
    this.list = BUILT_IN.map(clone);
    this.state = new Map();                // quest id -> { status, counts: {}, seen: Set }
    this.reset();
    this.wire();
  }

  reset() {
    this.state.clear();
    for (const q of this.list) this.state.set(q.id, { status: 'available', counts: q.objectives.map(() => 0), marks: q.objectives.map(() => new Set()) });
    this.walked = 0; this.lastPos = null;
    this.dispatchEvent(new Event('change'));
  }

  // ---------- Listening ----------
  // Nothing is polled that can be heard instead. The one exception is walking: there is no event for having
  // moved a metre, so the distance is added up from the walker's own position as it steps.
  wire() {
    const { openings, hotspots, props, viewer } = this.app;
    openings?.addEventListener('toggle', (e) => {
      const rec = e.detail?.rec;
      this.bump(e.detail?.open ? 'open' : 'shut', 1, rec);
    });
    props?.addEventListener('change', () => this.onProps());
    viewer?.addEventListener('capture', () => this.bump('photo', 1));
    this.app.onVisitHotspot = (i) => this.bump('visit', 1, i);
  }

  onProps() {
    for (const it of this.app.props?.items || []) {
      const id = (it.asset?.id || '') + ' ' + (it.asset?.name || '');
      this.bump('place', 1, it, id.toLowerCase());
    }
  }

  // Every tick: the ground covered on foot, how close the walker is to a creature it has been asked to
  // catch, and whether a car that was being driven has been left standing.
  update(dt) {
    const { walk, drive, props } = this.app;
    if (!this.active()) return;
    if (walk?.active) {
      if (this.lastPos) {
        const d = walk.pos.distanceTo(this.lastPos);
        if (d > 0.01 && d < 4) { this.walked += d; if (this.walked >= 1) { const n = Math.floor(this.walked); this.walked -= n; this.bump('walk', n); } }
      }
      this.lastPos = walk.pos.clone();
      // Catching is walking into it. Anything the quest names, within arm's reach, counts once.
      for (const it of props?.items || []) {
        const name = ((it.asset?.id || '') + ' ' + (it.asset?.name || '')).toLowerCase();
        const p = it.node?.getWorldPosition(new THREE.Vector3());
        if (p && p.distanceTo(walk.pos) < 1.6) this.bump('catch', 1, it, name);
      }
    } else this.lastPos = null;

    // Parking: a car that was being driven and has since been left alone, standing still.
    if (drive) {
      if (drive.active) this.droveLast = drive.car;
      else if (this.droveLast) { this.bump('park', 1, this.droveLast); this.droveLast = null; }
    }
  }

  // ---------- Counting ----------
  // A count only moves for a quest that has been accepted, only for objectives of that kind, and only once
  // per thing: opening the same door eight times is one door opened.
  bump(kind, n = 1, mark = null, matchText = '') {
    let moved = false;
    for (const q of this.list) {
      const st = this.state.get(q.id);
      if (!st || st.status !== 'active') continue;
      q.objectives.forEach((o, i) => {
        if (o.kind !== kind || st.counts[i] >= o.need) return;
        if (o.match && !String(matchText || '').includes(o.match)) return;
        if (mark !== null && mark !== undefined) {
          if (st.marks[i].has(mark)) return;
          st.marks[i].add(mark);
        }
        st.counts[i] = Math.min(o.need, st.counts[i] + n);
        moved = true;
      });
      if (moved && this.complete(q) && st.status === 'active') {
        st.status = 'ready';
        toast(`${q.title}: all done — hand it in from the quest book.`);
      }
    }
    if (moved) { this.syncNpcs(); this.dispatchEvent(new Event('change')); this.app.onQuestChange?.(); }
  }

  // Which job a given person hands out. Assigned once, by the order they were made into quest-givers, so a
  // building with several figures offers several different jobs and each person keeps theirs.
  forNpc(rec) {
    if (!rec) return null;
    if (!rec.questId) {
      const taken = new Set((this.app.npcs?.list || []).map((r) => r.questId).filter(Boolean));
      const free = this.list.find((q) => !taken.has(q.id)) || this.list[0];
      rec.questId = free?.id || null;
    }
    return this.list.find((q) => q.id === rec.questId) || null;
  }
  // The marker over a person's head follows the job: offered, in hand, or ready to hand back.
  syncNpcs() {
    for (const rec of this.app.npcs?.list || []) {
      const q = this.list.find((x) => x.id === rec.questId);
      rec.ready = !!q && this.status(q) === 'ready';
      rec.done = !!q && this.status(q) === 'done';
    }
    this.app.npcs?.sync?.();
  }
  complete(q) { const st = this.state.get(q.id); return q.objectives.every((o, i) => st.counts[i] >= o.need); }
  active() { return this.list.filter((q) => ['active', 'ready'].includes(this.state.get(q.id)?.status)); }
  status(q) { return this.state.get(q.id)?.status || 'available'; }

  accept(q) {
    const st = this.state.get(q.id); if (!st || st.status !== 'available') return;
    st.status = 'active';
    toast(`Taken on: ${q.title}`);
    this.dispatchEvent(new Event('change'));
  }
  handIn(q) {
    const st = this.state.get(q.id);
    if (!st || st.status !== 'ready') { toast('That one is not finished yet.'); return; }
    st.status = 'done'; st.at = Date.now();
    toast(`Finished: ${q.title}`);
    this.dispatchEvent(new CustomEvent('finished', { detail: q }));
    this.dispatchEvent(new Event('change'));
  }
  abandon(q) {
    const st = this.state.get(q.id); if (!st) return;
    st.status = 'available'; st.counts = q.objectives.map(() => 0); st.marks = q.objectives.map(() => new Set());
    this.dispatchEvent(new Event('change'));
  }

  // ---------- Saving ----------
  toJSON() {
    const out = {};
    for (const [id, st] of this.state) if (st.status !== 'available') out[id] = { s: st.status, c: st.counts };
    return out;
  }
  load(data) {
    if (!data) return;
    for (const [id, v] of Object.entries(data)) {
      const st = this.state.get(id); if (!st) continue;
      st.status = v.s; st.counts = (v.c || []).slice();
      // The marks are not saved: they only stop one door being counted twice in a session, and a door that
      // was already counted keeps its count anyway.
      while (st.counts.length < st.marks.length) st.counts.push(0);
    }
    this.dispatchEvent(new Event('change'));
  }

  // ---------- The quest book ----------
  // One line per objective, with how far it has got, and the one button that makes sense at this point:
  // take it on, hand it in, or give it up.
  render(into) {
    into.replaceChildren();
    const order = { ready: 0, active: 1, available: 2, done: 3 };
    const sorted = [...this.list].sort((a, b) => order[this.status(a)] - order[this.status(b)]);
    for (const q of sorted) {
      const st = this.state.get(q.id), status = st.status;
      const card = h('div', { class: 'qb-card ' + status });
      card.append(h('div', { class: 'q-top' },
        h('b', { text: q.title }),
        h('span', { class: 'q-tag', text: status === 'ready' ? 'ready to hand in' : status === 'done' ? 'done' : status === 'active' ? 'in hand' : 'offered' })));
      card.append(h('p', { class: 'q-brief', text: status === 'done' ? q.done : q.brief }));
      if (status === 'active' || status === 'ready') {
        const ul = h('ul', { class: 'q-objs' });
        q.objectives.forEach((o, i) => {
          const k = KINDS[o.kind] || { verb: o.kind, unit: 'thing', unitPlural: 'things' };
          const got = Math.min(st.counts[i], o.need), full = got >= o.need;
          const what = o.need === 1 ? k.unit : k.unitPlural;
          const li = h('li', { class: full ? 'got' : '' },
            h('span', { class: 'q-tick', html: full ? icon('check') : '' }),
            h('span', { text: `${k.verb} ${o.need} ${o.match ? o.match + ' ' : ''}${what}` }),
            h('span', { class: 'q-count', text: `${got}/${o.need}` }));
          ul.append(li);
        });
        card.append(ul);
      }
      const r = row(card, 'fill');
      if (status === 'available') button(r, { label: 'Take it on', kind: 'primary sm', onClick: () => this.accept(q) });
      if (status === 'active') button(r, { label: 'Give it up', kind: 'sm', onClick: () => this.abandon(q) });
      if (status === 'ready') button(r, { label: 'Hand it in', kind: 'primary sm', ic: 'check', onClick: () => this.handIn(q) });
      if (status === 'done') button(r, { label: 'Do it again', kind: 'sm', onClick: () => this.abandon(q) });
      into.append(card);
    }
    const n = this.list.filter((q) => this.status(q) === 'done').length;
    into.append(h('p', { class: 'lede', text: `${n} of ${this.list.length} finished.` }));
  }

  // The short version, for the corner of the screen while walking: the job in hand and what is left of it.
  renderTracker(into) {
    const live = this.active();
    into.hidden = !live.length;
    if (!live.length) return;
    into.replaceChildren();
    for (const q of live.slice(0, 2)) {
      const st = this.state.get(q.id);
      const box = h('div', { class: 'qt-item' }, h('b', { text: q.title }));
      q.objectives.forEach((o, i) => {
        const k = KINDS[o.kind] || { verb: o.kind, unit: '', unitPlural: '' };
        const got = Math.min(st.counts[i], o.need);
        box.append(h('span', { class: 'qt-line' + (got >= o.need ? ' got' : ''), text: `${k.verb} ${o.need === 1 ? k.unit : k.unitPlural} · ${got}/${o.need}` }));
      });
      if (st.status === 'ready') box.append(h('span', { class: 'qt-done', text: 'Hand it in (J)' }));
      into.append(box);
    }
  }
}
