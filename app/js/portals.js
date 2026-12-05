/* Daylight through the windows.

   A physical sky lights this building from every direction at once. Outdoors that is right: the sky really is
   all around you. Indoors it is quietly wrong, because it lights a room as though its walls were not there -
   the back of the room is as bright as the sill, shading has no direction, and the only remedy was the "Lights
   the model" slider, turned down by hand until the room looked tolerable and the garden looked dead.

   What actually lights a room in daylight is the patch of sky each window can see. So each window becomes a
   light the size of its own opening, carrying the sky's colour and strength, facing into the room; and the
   sky's own contribution indoors is damped by as much as the windows now give back. The result is what an
   interior photograph has and a lit model usually lacks: a gradient from the glass into the room, a direction
   to every shadow, and sills that are brighter than the wall behind you.

   Two things this does not do, both worth knowing. An area light in three casts no shadow, so the light of a
   window reaches through the wall beside it into the next room; keeping only the few windows nearest the
   camera, and keeping their strength short of dominant, is what holds that in check. And the sky's colour here
   is worked out from the sun's height and the cloud, not read back from the sky itself - near enough for light
   that arrives diffused, and the strength is on a slider for the rest.
*/
import * as THREE from 'three';

const _c = new THREE.Vector3();
const _t = new THREE.Vector3();
const _p = new THREE.Vector3();

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/* Is this piece of a window the glass? The piece records the name of its mesh's first material, which on a
   mesh carrying only one material is the piece's own; where a mesh carries several the name is no longer a
   safe guide, so the material itself is only consulted when there is just the one. */
const isPane = (p) => {
  if (/glass|glaz/i.test(p.mat || '')) return true;
  const m = p.mesh?.material;
  return !!m && !Array.isArray(m) && (m.transmission > 0 || m.userData?.glass || m.userData?.fastGlass
    || (m.transparent && m.opacity < 0.95));
};
// How far a set of points reaches along a direction.
const span = (pts, ax) => {
  let a = Infinity, b = -Infinity;
  for (const p of pts) { const d = p.dot(ax); if (d < a) a = d; if (d > b) b = d; }
  return [a, b];
};
/* Which way a window faces.

   The thinnest axis of a box round the window is the obvious answer and the wrong one, twice over. A window
   assembly is a frame, a sill, a reveal lining and its panes, which through the wall is often chunkier than
   the window is tall; and a wall that does not run along x or z gives an axis-aligned box with nothing thin
   about it at all. On this building both happen, and 30 of its 51 windows came out facing straight up - lit
   as roof lights, throwing a slab of daylight at the ceiling instead of into the room, which is the wash up
   the wall above the strip window that this was reported as.

   So it is asked of the glass, and of the pane's own outline rather than of a box: `shape()` has already
   fitted each piece's plan footprint and recorded the direction across it as `nrm`, which for a pane is the
   way it faces, whatever angle its wall runs at. Those points were captured with everything shut, so an open
   sash still reports the facing of the hole it belongs to. A pane lying flat with real width in plan is a
   roof light and faces up; a window with no glass to ask falls back to the thinnest axis of its box. */
const facing = (parts, size) => {
  let best = null, bestA = 0;
  for (const p of parts) {
    if (!isPane(p)) continue;
    const a = Math.max(p.w || 0, 0.01) * Math.max(p.h || 0, 0.01);
    if (a > bestA) { bestA = a; best = p; }
  }
  if (best) {
    if (best.h < 0.1 && best.t > 0.15) return new THREE.Vector3(0, 1, 0);
    if (best.nrm) {
      const n = new THREE.Vector3(best.nrm.x, 0, best.nrm.z);
      if (n.lengthSq() > 0.25) return n.normalize();
    }
  }
  const n = new THREE.Vector3();
  if (size.x <= size.y && size.x <= size.z) n.set(1, 0, 0);
  else if (size.z <= size.y) n.set(0, 0, 1);
  else n.set(0, 1, 0);
  return n;
};

/* How many windows may be lit at once. Each one is evaluated against every surface drawn, so this is a cost
   that scales with the whole picture, not with the window - and two are enough to give a room its direction.

   None at the lightest setting, which is what a phone is given. Two lights measured below the noise floor of
   a software renderer here (-6.5 % of a frame, i.e. nothing), but that machine is bound elsewhere and says
   little about a phone's shading; and allocating the first light rebuilds every shader that reads lights,
   which is a quarter of a second on a desktop and longer on a phone. What the panel must not do is offer the
   switch anyway, so it says which quality this needs (see `available`). */
// One more than are needed at High, so that when the nearest window changes the outgoing light has somewhere
// to fade out while the incoming one fades in, instead of a single light cutting from one window to another.
const BUDGET = { high: 3, balanced: 1, performance: 0 };

// How much of a lit window's light comes back up off the floor. A ceiling receives almost nothing directly -
// a window throws light nearly horizontally and a ceiling faces straight down, so the angle between them is
// about a right angle and the cosine term kills it - which is why interiors kept a dark lid. Real ceilings
// are lit by the floor. Measured against the ceiling, not guessed; see the note on BOUNCE_UP below.
const BOUNCE_UP = 0.35;

// How quickly a window light fades in or out when the set of lit windows changes, in units per second.
// Two thirds of a second, not a third: the swap is a change in where the light is coming from, and the eye
// forgives that far more readily when it is slower than a blink.
const FADE_RATE = 1.5;

// A window already lighting the room keeps its place until another is clearly nearer - thirty percent nearer
// in distance, which is this squared. Without it the ranking flips back and forth as you walk, and each flip
// is a different pair of windows lighting the room from different directions. Measured: with a plain nearest
// ranking, walking a straight line swapped the whole set at once and dropped the room 5% of screen luminance
// in a single frame, while the same walk with the feature off was perfectly smooth - so the churn, not the
// geometry, was the step people were seeing.
const KEEP_BIAS = 0.49;
/* How bright, in the scale this app actually lights in rather than in real-world nits.

   That distinction is worth the sentence it costs. A real overcast sky is some thousands of candela per square
   metre, and a window carrying it would be set to thousands here. But the sun in this viewer runs at about 4.4,
   and everything - the exposure, the fittings, the tone curve - is built around that. A window set to 22, which
   is where this started, delivers about ten times the sun to a wall a metre from the glass: the wall goes white,
   the bloom spreads it across the ceiling, and the room is ruined to light it.

   So the sky is pegged to the sun's own strength. A window of ordinary size, a couple of metres away, then
   gives something under half of what direct sun gives - which is about right for daylight indoors - and the
   whole thing follows the sun slider rather than drifting out of step with it. */
const SKY_OF_SUN = 1.6;
/* Big windows, and why they are not simply brighter.

   A sliding door is ten times the opening of a bathroom window, and in life it really does deliver ten times
   the light - into a room whose eye has adjusted to it. Here one exposure has to hold the whole walk through
   the house, so the honest version blows the wall beside the door to white while the back bedroom stays dim.
   The luminance is eased down for a large opening and up for a small one: a bigger window still gives more
   light overall, but the range between the largest and the smallest is compressed into what one exposure can
   carry. */
const REF_AREA = 2.2;
/* How much of the sky's all-directions lighting the windows take over indoors, at full strength.

   This was 0.4, and 0.4 was the whole reason interiors looked washed out. Measured in a room 3.4 m from its
   window: with the window light switched off the wall read *brighter* (mean 0.913) than with it on (0.895),
   because indoors the sky was still lighting the room through its walls at 60% strength and the indoor
   exposure boost was then multiplying that by 1.6. The room was lit about as hard as the outdoors, from
   every direction at once, before a single window contributed - so the windows had nothing left to shape.

   At 0.75 the same room reads 0.538 against 0.812 for the wall beside the window: the ratio between the two
   goes from 1.30 to 1.51, blown-out pixels beside the window from 1.06% to 0.08%, and nothing anywhere in
   the frame clips. A quarter of the sky is kept rather than none, as a floor under rooms the lit windows
   cannot reach. */
const TAKEOVER = 0.75;

export class Portals {
  constructor(viewer, openings) {
    this.v = viewer; this.openings = openings;
    this.rects = [];      // every window, as a rectangle in world space
    this.lights = [];     // the few that are lit
    this.t = 0; this.at = new THREE.Vector3(1e9, 0, 0);
    openings.addEventListener('change', () => this.build());
    viewer.addEventListener('model', () => this.build());
  }

  // Whether this quality setting lights windows at all, so the panel can say so rather than showing a
  // switch and a slider that quietly do nothing.
  get available() { return (BUDGET[this.v.S.cam.quality] ?? 0) > 0; }
  get on() { return this.v.S.scene.portals !== false && this.available; }
  get strength() { return Math.max(0, this.v.S.scene.portalLight ?? 1); }
  /* How much of the sky's own lighting the windows have taken over, for applyEnvLight to subtract.

     Deliberately not a function of the strength slider. It used to be, which made the slider a crossfade -
     turning it up dimmed the sky by as much as it brightened the windows, so the room's overall level
     barely moved and the control felt inert. The slider's job is the brightness of the light coming in
     through the windows and nothing else; how much of the sky a room has handed over is a fact about the
     room - where it is and what its windows can reach - and does not change because somebody turned the
     windows up. */
  share() {
    if (!this.on || !this.rects.length) return 0;
    return TAKEOVER * (this.v.insideK || 0) * this.reach();
  }
  /* How much the windows can be trusted to do the sky's job where the camera is standing.

     Measured as the light they actually put there, not as the distance to the nearest one. Distance was
     useless: the nearest window is by definition one of the ones we lit, so it was almost always within
     arm's reach of the budget and the answer was almost always "all of it" - which is how a room four
     metres from its only window ended up having three quarters of its sky taken away and nothing put back.

     A window's light falls off hard. A strip window gives about a third of direct sun at a metre and a
     twentieth of it at three, so beyond a couple of metres the windows genuinely are not doing the sky's
     job and should not be charged for it. This sums what each lit window delivers to this spot, by the
     standard rectangle-to-point factor, and hands over that share of the sky and no more. */
  delivered() {
    const cam = this.v.camera.position;
    let e = 0;
    for (const l of this.lights) {
      if (l.intensity <= 0) continue;
      const d = Math.max(0.35, l.position.distanceTo(cam));
      const a = l.width / 2 / d, b = l.height / 2 / d;
      e += Math.PI * l.intensity * ((a / Math.sqrt(1 + a * a)) * Math.atan(b / Math.sqrt(1 + a * a))
        + (b / Math.sqrt(1 + b * b)) * Math.atan(a / Math.sqrt(1 + b * b))) / (2 * Math.PI);
    }
    return e;
  }
  /* The delivered light at which the windows have earned the whole share, in the app's own scale where the
     sun is 4.4: about a quarter of direct sun, which is a window at arm's length. Divided by the strength,
     so this asks a question about the room rather than about the slider: how much would these windows put
     here at their normal setting. Turning them up then brightens the room instead of trading the sky for
     the windows one for one. */
  /* Eased, not taken raw.

     This is what decides how much of the sky's all-directions light the windows take over, and it is worked
     out from where the lit windows are. So the instant the set of lit windows changes - walking from one room
     to the next - it jumps, and since the sky lights every surface in the building, the whole room steps with
     it. That was the discontinuity left after the window lights themselves had been made to cross-fade: the
     lights were smooth and the ambient they were damping was not. Chased down by measuring a walk with the
     feature off, which was perfectly smooth, against the same walk with it on, which stepped 5% of screen
     luminance in one frame.

     Eased at the same rate the lights fade, so the two move together. */
  reach(dt = 0) {
    const raw = clamp(this.delivered() / (1.1 * Math.max(0.05, this.strength)), 0, 1);
    if (this.reachAt === undefined || !dt) { if (this.reachAt === undefined) this.reachAt = raw; return this.reachAt; }
    const rate = Math.min(1, dt * FADE_RATE);
    this.reachAt += (raw - this.reachAt) * rate;
    return this.reachAt;
  }

  /* Where the inside face of the wall is, measured rather than guessed.

     A ray sent from outside, through the wall just past the edge of the hole, crosses the outer face and
     then the inner one. The last surface it meets within a wall's thickness of the first is the face the
     room sees, and that is where the panel belongs. Four rays round the hole and the middle reading taken,
     so a sill, a downpipe or a picture hung on the other side cannot drag it off on its own. Nothing here
     depends on how the window itself is modelled. */
  wallInset(c, n, right, up, w, h) {
    const rc = this.rc || (this.rc = new THREE.Raycaster());
    rc.firstHitOnly = false; rc.far = 4; rc.near = 0;
    const picks = [];
    for (const [ox, oy] of [[w / 2 + 0.12, 0], [-(w / 2 + 0.12), 0], [0, h / 2 + 0.12], [0, -(h / 2 + 0.12)]]) {
      _p.copy(c).addScaledVector(right, ox).addScaledVector(up, oy).addScaledVector(n, -1.2);
      rc.set(_p, n);
      let hits;
      try { hits = rc.intersectObject(this.v.modelRoot, true); } catch (e) { continue; }
      if (!hits || !hits.length) continue;
      let base = -1, last = -1;
      for (const q of hits) {
        const o = q.object;
        if (!o.visible || o.userData?.prop || o.userData?.noCollide) continue;
        if (base < 0) { base = q.distance; last = q.distance; continue; }
        if (q.distance - base > 0.6) break;          // out the other side: that was the wall
        last = q.distance;
      }
      if (base >= 0) picks.push(last - 1.2);
    }
    if (!picks.length) return null;
    picks.sort((a, b) => a - b);
    return picks[picks.length >> 1];
  }

  /* Every window as a rectangle: where it is, how big, and which way it faces into the building.

     Measured from the pieces the opening was read from, which were captured with everything shut, and not
     from the window's bounding box as it stands. A window that is open has its sash swung out into the room,
     and a box drawn round that is neither the size nor the place of the hole in the wall - so an open window
     was lighting the room from a rectangle hanging in mid-air beside itself.

     Sashes side by side are then merged. A strip window is usually several openings in a row sharing one
     plane, and lighting them separately is both wasteful - each costs a light out of a budget of two - and
     visibly wrong: one pane blazes and the one next to it stays dark, which is the "light through half the
     window" this came from.

     Kept in the model's own frame rather than the world's, so levelling or re-fitting the building afterwards
     carries the windows with it instead of leaving the light behind. */
  build() {
    this.rects = [];
    const m = this.v.model, mid = this.v.bounds?.getCenter(new THREE.Vector3());
    if (!m || !mid) return this.sync();
    m.updateWorldMatrix(true, false);
    const raw = [];
    for (const rec of this.openings.list || []) {
      if (rec.kind !== 'window') continue;
      const parts = this.openings.partsOf(rec) || [];
      const all = [], pane = [];
      for (const part of parts) {
        const pts = part.pts || [];
        for (const q of pts) all.push(q);
        if (isPane(part)) for (const q of pts) pane.push(q);
      }
      if (all.length < 3) continue;
      const box = new THREE.Box3().setFromPoints(all), s = box.getSize(new THREE.Vector3());
      if (Math.max(s.x, s.y, s.z) < 0.25) continue;        // a vent, not a window
      const n = facing(parts, s);
      if (n.dot(_t.copy(mid).sub(box.getCenter(_c))) < 0) n.negate();
      // The window's own frame: across it, up it, and out of it. A wall window's width then runs along the
      // wall whatever angle the wall is at, and its height is the height of the hole.
      const up = Math.abs(n.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      up.addScaledVector(n, -up.dot(n)).normalize();
      const right = new THREE.Vector3().crossVectors(up, n).normalize();
      raw.push({ n, up, right, pane: pane.length >= 3 ? pane : all, all });
    }
    /* Merge what is really one opening: facing the same way, in the same plane, close enough to touch. A
       strip window is several openings in a row sharing one plane, and lighting them separately is both
       wasteful - each costs a light out of a budget of two - and visibly wrong: one pane blazes and the one
       next to it stays dark. Measured in the run's own frame rather than against axis-aligned boxes, so a
       run along a diagonal wall merges as readily as one along x. */
    const runs = [];
    for (const r of raw) {
      const g = runs.find((q) => {
        if (q.n.dot(r.n) <= 0.98) return false;
        const [a0, a1] = span(q.all, q.n), [b0, b1] = span(r.all, q.n);
        if (Math.min(a1, b1) < Math.max(a0, b0) - 0.25) return false;
        for (const ax of [q.right, q.up]) {
          const [c0, c1] = span(q.all, ax), [d0, d1] = span(r.all, ax);
          if (Math.min(c1, d1) < Math.max(c0, d0) - 0.6) return false;
        }
        return true;
      });
      if (g) { g.pane.push(...r.pane); g.all.push(...r.all); }
      else runs.push({ n: r.n.clone(), up: r.up.clone(), right: r.right.clone(), pane: r.pane.slice(), all: r.all.slice() });
    }
    const inv = new THREE.Matrix4().copy(m.matrixWorld).invert();
    for (const g of runs) {
      /* The hole, not the joinery.

         What lights a room is the hole in the wall, so that is what the panel is: the opening's full extent
         across its own plane, frame and all, standing on the inside face of the wall. Reading the window's
         structure - which piece is the pane, how deep the reveal runs, where the sill projects - was a way
         of inferring that, and on a real CAD export it kept inferring it wrong. The glass is still asked
         which way the hole faces, because a pane is a sheet and nothing else in the assembly answers that
         reliably; everything after that is the hole itself. */
      const [r0, r1] = span(g.all, g.right), [u0, u1] = span(g.all, g.up), [d0, d1] = span(g.all, g.n);
      const w = r1 - r0, h = u1 - u0;
      if (w < 0.2 || h < 0.2) continue;
      const cd = (d0 + d1) / 2;
      const c = new THREE.Vector3()
        .addScaledVector(g.right, (r0 + r1) / 2)
        .addScaledVector(g.up, (u0 + u1) / 2)
        .addScaledVector(g.n, cd);
      /* How deep the light has to stand to be clear of the window itself.

         A rect light in three lights one side only: LTC_Evaluate returns nothing for a surface behind the
         plane of the light. That is the whole answer to the window mirroring its own light, and it is worth
         saying why the answer is not the obvious one. A light can be given a layer of its own, and three
         tests that layer against the camera - not against each object - so a light on a layer the camera is
         not on is never collected and lights nothing whatsoever. That is what I did first, and it switched
         the feature off rather than keeping it off the glass.

         So the light stands at the innermost face of the assembly instead: pane, frame, reveal and trim all
         fall behind it and receive nothing, while the room in front of it gets the lot. It is also what is
         physically true - a window does not light the wall it sits in, and the wall is in that plane. */
      const gi = clamp((this.wallInset(c, g.n, g.right, g.up, w, h) ?? (d1 - cd)) + 0.01, 0.02, 0.6);
      this.rects.push({
        lc: c.clone().applyMatrix4(inv),                   // in the model's frame
        ln: g.n.clone().transformDirection(inv).normalize(),
        lu: g.up.clone().transformDirection(inv).normalize(),
        c: c.clone(), n: g.n.clone(), up: g.up.clone(), gi,
        w: w * 0.94, h: h * 0.94, area: w * h,
      });
    }
    this.sync();
  }

  // Keep the nearest few lit, and only while the camera is inside.
  /* Every frame, not every 0.3 seconds or every metre walked.

     This used to be throttled - sync() ran only if a third of a second had passed or the camera had moved a
     whole metre - which is the other half of the reported stepping. The lit windows were re-chosen in jumps,
     and each jump cut one window off and another on at full strength. Now the choice is continuous and the
     change between choices is faded. It is affordable because sync() asks for a redraw only when something
     it owns actually moved, so a still camera still reaches a still frame and goes on refining it.
  */
  update(dt) {
    if (!this.rects.length) return;
    this.sync(dt);
  }

  /* Changing how many lights a scene holds makes three rebuild every shader that reads them: one more area
     light cost 29 new programs and a quarter of a second, measured on this building. Doing that as you walk
     from room to room - which is exactly what "light the nearest windows" asks for - is a freeze on every
     doorway. So the lights are made once, the first time you go inside, and after that they are only ever
     moved and dimmed: the count never changes, so nothing is ever rebuilt. A window with nothing to light
     sits at zero rather than being taken away. */
  allocate(n) {
    if (this.lights.length === n) return;
    for (const l of this.lights) { l.parent?.remove(l); l.target?.parent?.remove(l.target); l.dispose(); }
    this.lights = [];
    for (let i = 0; i < n; i++) {
      const l = new THREE.RectAreaLight(0xffffff, 0, 1, 1);
      l.name = '__portal'; l.userData.noAO = true; l.userData.noMirror = true;
      l.userData.rect = null; l.userData.fade = 0;
      this.v.scene.add(l);
      this.lights.push(l);
    }
    // The floor bounce that lights the ceiling. A hemisphere light with a black sky and a lit ground gives
    // exactly the right shape for it: a surface facing straight down takes all of it, a wall half, the floor
    // none - which is what light coming up off a floor does. It costs one more light in the shader and no
    // extra pass. Allocated alongside the windows so it comes and goes with them.
    if (n > 0 && !this.bounce) {
      this.bounce = new THREE.HemisphereLight(0x000000, 0xffffff, 0);
      this.bounce.name = '__portalBounce';
      this.bounce.userData.noAO = true; this.bounce.userData.noMirror = true;
      this.v.scene.add(this.bounce);
    } else if (n === 0 && this.bounce) {
      this.bounce.parent?.remove(this.bounce); this.bounce.dispose(); this.bounce = null;
    }
  }
  /* Called every frame the camera is indoors, not just while walking in or out.

     It used to be called only while `insideK` was easing, which meant the lit windows were chosen once, as
     the ease finished, and then left alone. Walk to another room and the first room's windows were still the
     ones lit; the only thing that re-picked them was the inside/outside test flipping, which happens right
     beside a window - where it also drags the room's whole exposure down and back up. That was the reported
     stepping: dark when you turned away, bright when you came close.

     Everything here is now continuous: the windows are re-chosen every frame, a window joining or leaving
     the lit set fades rather than cuts, and the sky's share is handed over without a threshold. Nothing asks
     for a redraw unless something actually moved, or the still frame would never settle.
  */
  sync(dt = 0) {
    const budget = this.on ? (BUDGET[this.v.S.cam.quality] ?? 0) : 0;
    const k = this.v.insideK || 0;
    if (budget !== this.lights.length && (budget === 0 || k > 0.02)) this.allocate(budget);
    let changed = false;
    if (!this.lights.length) { if (this.takeover()) this.v.requestRender(); return; }
    const cam = this.v.camera.position;
    for (const r of this.rects) this.place(r);
    // How many windows actually light the room: one fewer than there are lights, so a departing window
    // always has somewhere to fade out while its replacement fades in. With a single light there is no
    // spare and it fades down and back up in place, which still beats a cut.
    const useN = this.lights.length > 1 ? this.lights.length - 1 : 1;
    const lit = new Set();
    for (const l of this.lights) if (l.userData.rect && (l.userData.fade || 0) > 0.5) lit.add(l.userData.rect);
    const want = this.rects
      .map((r) => ({ r, d: r.c.distanceToSquared(cam) * (lit.has(r) ? KEEP_BIAS : 1) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, useN)
      .map((h) => h.r);
    const sky = this.skyLook();
    const rate = Math.min(1, Math.max(dt, 1 / 120) * FADE_RATE);

    const lightsOn = [];
    const held = new Set();
    for (const l of this.lights) if (l.userData.rect && want.includes(l.userData.rect)) held.add(l.userData.rect);
    const spare = want.filter((r) => !held.has(r));

    for (const l of this.lights) {
      const keep = !!l.userData.rect && want.includes(l.userData.rect);
      if (keep) l.userData.fade = Math.min(1, (l.userData.fade || 0) + rate);
      else {
        l.userData.fade = Math.max(0, (l.userData.fade || 0) - rate);
        if (l.userData.fade <= 0.001 && spare.length) l.userData.rect = spare.shift();
      }
      const r = l.userData.rect;
      if (r) lightsOn.push(l);
    }

    /* Hold the total amount of window light steady while the set changes.

       The fades were written for one window being replaced by one other, where the pair adds to one all the
       way through. Walking from room to room replaces the whole set at once, and then the fades in flight do
       not add up: measured mid-swap they were 0.35, 0.47 and 1, a sum of 1.82 where two windows' worth was
       wanted, and the room dipped by 6% of screen luminance in a single frame. That was the step that
       survived the first attempt at this. Scaling the fades so they sum to the number of windows that ought
       to be lighting the room closes the gap, whatever is in flight.

       Only once properly indoors: fading up from nothing on the way in is insideK's job, and normalising
       there would make the room snap to full brightness the moment the first window was picked. */
    const sumFade = lightsOn.reduce((a, l) => a + (l.userData.fade || 0), 0);
    const norm = k > 0.9 && sumFade > 0.05 ? Math.min(3, useN / sumFade) : 1;

    for (const l of this.lights) {
      const r = l.userData.rect;
      let lit = 0;
      if (r) {
        l.width = r.w; l.height = r.h;
        l.position.copy(r.c).addScaledVector(r.n, r.gi);   // just inside the innermost face (see build)
        l.up.copy(r.up);                                   // so the rect's width runs along the wall
        l.lookAt(r.c.x + r.n.x * 2, r.c.y + r.n.y * 2, r.c.z + r.n.z * 2);
        l.color.copy(sky.color);
        lit = k <= 0.02 ? 0 : this.nitsFor(r, sky) * k * l.userData.fade * norm;
      }
      if (Math.abs(lit - l.intensity) > 1e-4) changed = true;
      l.intensity = lit;
    }

    // The floor bounce, following whatever the windows are actually delivering, so it comes and goes with
    // them rather than sitting on the room as a flat fill.
    if (this.bounce) {
      const sum = this.lights.reduce((a, l) => a + l.intensity, 0);
      const bi = BOUNCE_UP * sum / Math.max(1, useN);
      this.bounce.groundColor.copy(sky.color);
      if (Math.abs(bi - this.bounce.intensity) > 1e-4) changed = true;
      this.bounce.intensity = bi;
    }

    this.reach(dt);                    // step the easing once per frame, before the share is read
    if (this.takeover()) changed = true;
    if (changed) this.v.requestRender();
  }

  /* Hand the sky's share over. applyEnvLight guards itself against being asked for a value it already has,
     so this can be called on every frame: the handover is continuous now rather than moving in steps of
     0.02, which was the other half of the stepping. */
  takeover() { return !!this.v.applyEnvLight(); }

  // How many windows are actually lighting the room, for the panel to say so.
  get litCount() { let n = 0; for (const l of this.lights) if (l.intensity > 0) n++; return n; }

  // Where the opening is now: its place in the model carried into the world.
  place(r) {
    const m = this.v.model;
    if (!m || !r.lc) return r;
    m.updateWorldMatrix(true, false);
    r.c.copy(r.lc).applyMatrix4(m.matrixWorld);
    r.n.copy(r.ln).transformDirection(m.matrixWorld).normalize();
    r.up.copy(r.lu).transformDirection(m.matrixWorld).normalize();
    return r;
  }

  // The sky as a window sees it: blue and bright on a clear day, grey and flatter under cloud, warm and low at
  // either end of the day, nothing at night (when the fittings have the room anyway).
  skyLook() {
    const S = this.v.S, el = this.v.sunEl ?? 0.6, cloud = clamp(S.sun?.cloud ?? 0, 0, 1);
    const day = smooth(-0.14, 0.22, el);
    // Blue, but not as blue as the sky looks: much of what a window actually delivers is sky light already
    // bounced off the ground and the reveal, and an eye in a room adapts to call it white. A saturated sky
    // colour here turns every wall baby blue.
    const color = new THREE.Color(0.80, 0.87, 1.0).lerp(new THREE.Color(0.95, 0.955, 0.97), cloud);
    const low = (1 - smooth(0.02, 0.3, el)) * (1 - cloud) * 0.45;   // sunrise and sunset through the glass
    color.lerp(new THREE.Color(1.0, 0.74, 0.46), low);
    const sun = S.sun?.intensity ?? 1;
    return { color, nits: SKY_OF_SUN * 4.4 * sun * day * (1 - 0.35 * cloud) * this.strength };
  }

  // The luminance a particular opening carries, eased by its size (see REF_AREA).
  nitsFor(r, sky) { return sky.nits * clamp(Math.sqrt(REF_AREA / Math.max(0.3, r.w * r.h)), 0.45, 1.3); }

  dispose() {
    for (const l of this.lights) { l.parent?.remove(l); l.target?.parent?.remove(l.target); l.dispose(); }
    this.lights = []; this.rects = [];
  }
}
