// Birds around the building: small birds and doves that fly about it, land on its roofs, walls and ledges, sit
// a while and take off again (also when you come close). They come and go: now and then one flies off and
// another arrives. They keep to the building itself: the uploaded model without its ground, planting, water
// and placed objects.
//
// Kiwi are placed objects (Scene > Objects): each wanders from the spot it was put on, stops to probe the ground
// with its beak, and trots off when you come close.
//
// The flying models (models/bird_*.glb) are cloned per bird and face +Z. The small bird has fly, idle and landing
// clips; the dove only flaps, so its wings are folded by hand when it sits; the kiwi has a run cycle, slowed to
// a walk.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { fetchGLB, parseGLB } from './props.js';

const KINDS = {
  sparrow: { file: './models/bird_sparrow.glb', length: 0.19, speed: 6.5, turn: 2.6, flap: 2.4, share: 0.68 },
  dove: { file: './models/bird_dove.glb', length: 0.62, speed: 8.5, turn: 1.6, flap: 7, share: 0.32 }, // length = wingspan
};
const KIWI = { speed: 0.5, range: 8 }; // walking pace, m/s; how far from home it strays, m
// Not the building: ground, roads and paths, planting, water.
const SITE = /lawn|grass|ground|terrain|soil|earth|\bsite\b|landscape|topo|road|\bpath|paving|pavement|paver|driveway|kerb|curb|plant|tree|shrub|hedge|garden|bush|flower|leaf|leaves|canopy|foliage|vegetation|water|pool|pond/i;
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const rnd = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();

export class Birds {
  constructor(viewer, walk) {
    this.v = viewer; this.walk = walk;
    this.group = new THREE.Group(); this.group.name = '__birds'; this.group.visible = false;
    viewer.helpers.add(this.group);
    this.birds = []; this.tpl = {}; this.perches = []; this.loading = null; this.ready = false;
    this.kiwis = []; this.props = null; this.part = new WeakMap();
    viewer.addEventListener('model', () => this.reset());
    viewer.addEventListener('section', () => this.sync());
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
  }

  get wanted() { const S = this.v.S; return S.fx.birds !== false && !!this.v.model && !S.section.on; }
  setEnabled(on) { this.v.S.fx.birds = on; this.sync(); }
  setCount(n) { this.v.S.fx.birdCount = n; this.reset(); }

  // Load the three models once (only when birds are first wanted).
  load() {
    if (this.loading) return this.loading;
    const one = async (kind) => {
      const K = KINDS[kind], g = await parseGLB(await fetchGLB(K.file));
      const s = g.scene; s.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(s, true), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
      // Stands on its feet at the origin, scaled to life size.
      const k = K.length / (kind === 'dove' ? size.x : size.z);
      s.position.set(-c.x, -box.min.y, -c.z).multiplyScalar(k); s.scale.multiplyScalar(k);
      s.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; o.userData.noAO = true; o.raycast = () => {};
        for (const m of [].concat(o.material)) { m.userData.noEdit = true; if (m.map) m.map.anisotropy = 4; if (kind === 'sparrow') m.vertexColors = true; }
      });
      const clip = (n) => g.animations.find((a) => a.name.endsWith(n)) || g.animations[0];
      this.tpl[kind] = { scene: s, clips: kind === 'sparrow' ? { fly: clip('fly'), idle: clip('idle'), land: clip('landing') } : { fly: g.animations[0] } };
    };
    this.loading = Promise.all(Object.keys(KINDS).map(one)).then(() => { this.ready = true; this.sync(); }).catch(() => { /* no birds: the scene is fine without them */ });
    return this.loading;
  }

  reset() { for (const b of this.birds) this.group.remove(b.root); this.birds = []; this.perches = []; this.built = false; this.part = new WeakMap(); this.sync(); }
  sync() {
    const on = this.wanted;
    if (on && !this.ready) { this.load(); return; }
    if (on && !this.built) this.populate();
    this.group.visible = on && this.birds.length > 0;
    this.seen = undefined; this.seeT = 0; if (!this.group.visible) this.v.setAnimating('birds', false); // update() asks for frames while one is in view
    this.v.requestRender();
  }

  // ---------- The building: where birds can sit and fly ----------
  // Part of the building itself? Not the ground, planting, water, or anything placed in the scene.
  isBuilding(o) {
    let r = this.part.get(o);
    if (r === undefined) {
      r = o !== this.v.groundMesh && !o.userData.isGround && !o.userData.plant && (this.loose || (!o.userData.landscape && !SITE.test([].concat(o.material).map((m) => m?.name || '').join(' '))));
      for (let p = o; r && p && p !== this.v.model; p = p.parent) if (p.userData.prop || (!this.loose && SITE.test(p.name))) r = false;
      this.part.set(o, r);
    }
    return r;
  }
  survey(loose = false) {
    this.loose = loose; this.part = new WeakMap();
    const v = this.v, core = new THREE.Box3(), tmp = new THREE.Box3();
    v.model.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && v.visibleChain(o) && this.isBuilding(o)) core.union(tmp.setFromObject(o)); });
    const b = (this.core = core.isEmpty() ? v.bounds.clone() : core);
    this.top = b.max.y; this.base = b.min.y;
    this.centre = b.getCenter(new THREE.Vector3()); this.R = Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
    // Perches: places on the building, seen from the sky, that face up and are off the ground (roofs, parapets,
    // ledges, balconies).
    const P = [], nm = new THREE.Matrix3(), o = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < 400 && P.length < 90; i++) {
      const x = rnd(b.min.x, b.max.x), z = rnd(b.min.z, b.max.z);
      const h = v.rayHit(o.set(x, this.top + 2, z), DOWN, this.top - b.min.y + 4);
      if (!h || !h.face || !this.isBuilding(h.object)) continue;
      const m = Array.isArray(h.object.material) ? h.object.material[h.face.materialIndex ?? 0] : h.object.material;
      if (!m || m.transparent || m.transmission > 0 || m.userData.glass) continue; // not on glass
      if (n.copy(h.face.normal).applyMatrix3(nm.getNormalMatrix(h.object.matrixWorld)).normalize().y < 0.75) continue;
      if (h.point.y < this.base + 0.9) continue;
      P.push({ p: h.point.clone(), taken: null });
    }
    // Nothing recognised as the building (everything is named like ground or planting): take the whole model.
    if (!loose && P.length < 6) return this.survey(true);
    this.perches = P;
  }
  // A point in open air close around the building (far: just out of sight of it, where birds leave and arrive).
  airPoint(far = false) {
    for (let i = 0; i < 10; i++) {
      const a = rnd(0, Math.PI * 2), r = far ? this.R + rnd(18, 26) : rnd(0.25, 1) * (this.R + 6);
      const p = new THREE.Vector3(this.centre.x + Math.cos(a) * r, far ? this.top + rnd(6, 12) : rnd(this.base + 2.5, this.top + 5), this.centre.z + Math.sin(a) * r);
      if (far || !this.v.rayHit(p, UP, 40)) return p; // not under a roof
    }
    return new THREE.Vector3(this.centre.x, this.top + 5, this.centre.z);
  }

  populate() {
    this.built = true;
    if (!this.v.bounds) return;
    this.survey();
    // Phones: keep a couple at most so a parked camera can go idle (each bird holds the render loop).
    let n = Math.max(0, Math.round(this.v.S.fx.birdCount ?? 7));
    if (this.v.isPhone) n = Math.min(n, 2);
    for (let i = 0; i < n; i++) this.add(Math.random() < KINDS.sparrow.share ? 'sparrow' : 'dove');
  }

  add(kind) {
    const T = this.tpl[kind], K = KINDS[kind];
    const root = new THREE.Group(); root.rotation.order = 'YXZ';
    const body = cloneSkinned(T.scene); root.add(body);
    const mixer = new THREE.AnimationMixer(body), act = {};
    for (const [k, c] of Object.entries(T.clips)) act[k] = mixer.clipAction(c);
    const b = { kind, K, root, body, mixer, act, pos: root.position, dir: new THREE.Vector3(0, 0, 1), yaw: rnd(0, 6.28), roll: 0, state: '', t: 0, timer: 0, perch: null, target: new THREE.Vector3(), legs: 0, look: 0, speed: 0, fold: 0 };
    if (kind === 'dove') {
      b.wings = ['Bird_LeftWing_Pivot', 'Bird_RightWing_Pivot'].map((nm, i) => { let bone = null; body.traverse((o) => { if (o.isBone && o.name.startsWith(nm)) bone = o; }); return bone && { bone, rest: bone.quaternion.clone(), side: i ? -1 : 1 }; }).filter(Boolean);
    }
    if (Math.random() < 0.5 && this.sit(b, this.freePerch(null))) { /* starts out sitting */ }
    else { b.pos.copy(this.airPoint()); b.dir.set(rnd(-1, 1), 0, rnd(-1, 1)).normalize(); this.fly(b); }
    this.birds.push(b); this.group.add(root);
  }

  // ---------- Flying birds ----------
  freePerch(from) {
    const free = this.perches.filter((p) => !p.taken);
    for (let i = 0; i < 8 && free.length; i++) {
      const p = free[(Math.random() * free.length) | 0];
      if (!from) return p;
      // A clear run in to just above it.
      const to = _v.copy(p.p).setY(p.p.y + 0.6), d = to.clone().sub(from), L = d.length();
      if (L < 60 && !this.v.rayHit(from, d.normalize(), L)) return p;
    }
    return null;
  }
  play(b, name, { loop = true, fade = 0.15, scale = 1 } = {}) {
    const a = b.act[name]; if (!a) return;
    for (const [k, o] of Object.entries(b.act)) if (k !== name && o.isRunning()) o.fadeOut(fade);
    a.reset(); a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = !loop; a.timeScale = scale; a.fadeIn(fade).play();
  }
  fly(b, target) {
    if (b.perch) { b.perch.taken = null; b.perch = null; }
    b.state = 'fly'; b.target.copy(target || this.airPoint()); b.legs = (rnd(1, 4)) | 0; b.speed = b.K.speed * 0.5; b.t = 0;
    if (b.dir.y < 0.3) { b.dir.y = 0.6; b.dir.normalize(); } // up and away
    this.play(b, 'fly', { scale: b.K.flap });
  }
  sit(b, perch) {
    if (!perch) return false;
    if (b.perch) b.perch.taken = null;
    perch.taken = b; b.perch = perch; b.state = 'perch'; b.pos.copy(perch.p); b.timer = rnd(5, 20); b.look = rnd(1, 4); b.roll = 0; b.speed = 0;
    b.root.rotation.set(0, b.yaw, 0);
    if (b.kind === 'sparrow') this.play(b, 'idle', { fade: 0.25 }); else { b.act.fly.stop(); b.fold = 0; }
    return true;
  }
  flyStep(b, dt) {
    const K = b.K, to = _v.copy(b.target).sub(b.pos), dist = to.length();
    b.t += dt;
    if (b.state === 'land') {
      // Down onto the perch, slowing; the last moments use the landing clip (small bird) or a glide (dove).
      const sp = THREE.MathUtils.clamp(dist * 2.6, 0.5, K.speed * 0.8);
      if (dist < 0.06 || b.t > 6) { this.sit(b, b.perch); return; }
      b.dir.lerp(to.divideScalar(dist), 1 - Math.exp(-6 * dt)).normalize();
      const step = Math.min(dist, sp * dt), hit = this.v.rayHit(b.pos, b.dir, step + 0.2);
      // Something between the bird and its perch: give up on this one and go round again.
      if (hit && hit.distance < dist - 0.2) { this.bounce(b, hit); this.fly(b); return; }
      b.pos.addScaledVector(b.dir, step);
      if (b.kind === 'sparrow' && dist < 0.9 && !b.landing) { b.landing = true; this.play(b, 'land', { loop: false, fade: 0.1 }); }
    } else {
      // Something in the way: climb over it.
      b.probe = (b.probe || 0) - dt;
      if (b.probe <= 0) { b.probe = 0.2; b.blocked = !!this.v.rayHit(b.pos, b.dir, 2 + b.speed * 0.6); }
      const want = to.divideScalar(dist || 1);
      if (b.blocked) want.addScaledVector(UP, 1.6).normalize();
      const yaw0 = Math.atan2(b.dir.x, b.dir.z);
      b.dir.lerp(want, 1 - Math.exp(-K.turn * dt)).normalize();
      b.speed += (K.speed - b.speed) * Math.min(1, dt * 1.5);
      // Never below head height over the ground, and never through anything: turn along it and up.
      if (b.pos.y < this.base + 1.2 && b.dir.y < 0.25) { b.dir.y = 0.25; b.dir.normalize(); }
      const step = b.speed * dt, hit = this.v.rayHit(b.pos, b.dir, step + 0.3);
      if (hit) { this.bounce(b, hit); b.speed *= 0.6; b.probe = 0; }
      else b.pos.addScaledVector(b.dir, step);
      let dy = Math.atan2(b.dir.x, b.dir.z) - yaw0; if (dy > Math.PI) dy -= 2 * Math.PI; if (dy < -Math.PI) dy += 2 * Math.PI;
      b.roll += (THREE.MathUtils.clamp((-dy / Math.max(dt, 1e-3)) * 0.35, -0.8, 0.8) - b.roll) * Math.min(1, dt * 5);
      // Doves glide between bursts of flapping when not climbing.
      if (b.kind === 'dove') { const glide = b.dir.y < 0.08 && Math.sin(b.t * 0.9 + b.yaw) > 0.25; b.act.fly.timeScale += ((glide ? 0.15 : K.flap) - b.act.fly.timeScale) * Math.min(1, dt * 4); }
      if (dist < 1.5 || b.t > 14) this.arrived(b);
    }
    b.yaw = Math.atan2(b.dir.x, b.dir.z);
    b.root.rotation.set(-Math.asin(THREE.MathUtils.clamp(b.dir.y, -0.9, 0.9)) * 0.8, b.yaw, b.state === 'land' ? 0 : b.roll);
  }
  // Turn away from a surface that is in the way: along it, and up.
  bounce(b, hit) {
    const n = hit.face ? _v.copy(hit.face.normal).transformDirection(hit.object.matrixWorld) : _v.copy(b.dir).negate();
    if (n.dot(b.dir) > 0) n.negate();
    b.dir.addScaledVector(n, -b.dir.dot(n) * 1.6).addScaledVector(UP, 0.7).normalize();
  }
  arrived(b) {
    if (b.leaving) { // gone; another turns up after a while
      b.leaving = false; b.state = 'away'; b.root.visible = false; b.timer = rnd(4, 18);
      return;
    }
    b.t = 0;
    if (--b.legs > 0) { b.target.copy(this.airPoint()); return; }
    if (Math.random() < 0.12 && this.birds.length > 2) { b.leaving = true; b.target.copy(this.airPoint(true)); return; }
    const p = this.freePerch(b.pos);
    if (p) { p.taken = b; b.perch = p; b.state = 'land'; b.landing = false; b.target.copy(p.p); if (b.kind === 'dove') b.act.fly.timeScale = b.K.flap; }
    else { b.legs = 1; b.target.copy(this.airPoint()); }
  }
  perchStep(b, dt, scare) {
    b.timer -= dt; b.look -= dt;
    if (b.look <= 0) { b.look = rnd(1.5, 5); b.turn = b.yaw + rnd(-1.4, 1.4); }
    if (b.turn !== undefined) { b.yaw += (b.turn - b.yaw) * Math.min(1, dt * 7); b.root.rotation.y = b.yaw; }
    // The dove tucks its wings in along its body.
    if (b.wings) {
      b.fold = Math.min(1, b.fold + dt * 2.5);
      for (const w of b.wings) w.bone.quaternion.copy(w.rest).multiply(_q.setFromEuler(_e.set(0, w.side * 1.42 * b.fold, -0.42 * b.fold, 'YZX')));
    }
    if (b.timer <= 0 || (scare && b.pos.distanceToSquared(scare) < 9)) { b.dir.set(Math.sin(b.yaw), 0.7, Math.cos(b.yaw)).normalize(); b.turn = undefined; this.fly(b); }
  }

  // ---------- Kiwi (placed objects) ----------
  // Follows the placed objects: every kiwi among them gets a walker; moving one sends it back to its new home.
  setProps(props) {
    this.props = props;
    const sync = () => this.syncKiwis();
    props.addEventListener('change', sync);
    this.v.addEventListener('model', () => { this.kiwis = []; setTimeout(sync, 0); });
  }
  syncKiwis() {
    const P = this.props, items = P.items.filter((i) => i.asset.kind === 'animal' && !i.asset.rig); // cats.js has the cats
    this.kiwis = this.kiwis.filter((k) => items.includes(k.item));
    for (const it of items) {
      if (this.kiwis.some((k) => k.item === it)) continue;
      const mover = it.node.getObjectByName('mover'), clip = it.asset.clips?.[0]; if (!mover || !clip) continue;
      const mixer = new THREE.AnimationMixer(mover), fly = mixer.clipAction(clip); fly.play();
      this.kiwis.push({ item: it, mover, mixer, act: { fly }, pos: new THREE.Vector3(), home: new THREE.Vector3(1e9, 0, 0), target: new THREE.Vector3(), yaw: it.yaw, pitch: 0, state: 'pause', timer: 0, peck: 0 });
    }
    for (const k of this.kiwis) {
      const home = P.worldPos(k.item);
      if (home.distanceToSquared(k.home) > 4e-4 || k.yaw0 !== k.item.yaw) { k.home.copy(home); k.yaw0 = k.item.yaw; k.pos.copy(home); k.yaw = k.item.yaw; this.kiwiPause(k, rnd(0.8, 2.5)); this.place(k); }
    }
    this.v.setAnimating('kiwi', this.kiwis.length > 0);
  }
  // Put the body where the kiwi is (the placed object itself stays at home).
  place(b) {
    const node = b.item.node; node.updateMatrixWorld(true);
    b.mover.position.copy(node.worldToLocal(_v.copy(b.pos)));
    b.mover.rotation.set(b.pitch, b.yaw - b.item.yaw, 0);
  }
  // The floor under a kiwi at (x, z), from about its own height: any surface it could step onto, indoors or out.
  floorUnder(x, y, z) {
    const h = this.v.rayHit(_v.set(x, y + 0.45, z), DOWN, 1.1);
    if (!h) return null;
    const m = [].concat(h.object.material)[h.face?.materialIndex ?? 0] || [].concat(h.object.material)[0];
    if (m && (m.userData.waterOn || m.transmission > 0)) return null; // not across the pool
    return h.point.y;
  }
  kiwiPause(b, t) { b.state = 'pause'; b.timer = t; b.act.fly.timeScale = 0; b.peck = rnd(0, 6); }
  kiwiGo(b, away) {
    // A few metres off in a fresh direction, over floor all the way, clear of walls, and not too far from home.
    const fromHome = Math.hypot(b.pos.x - b.home.x, b.pos.z - b.home.z), homeward = Math.atan2(b.home.x - b.pos.x, b.home.z - b.pos.z);
    for (let i = 0; i < 12; i++) {
      const a = away !== undefined && i < 4 ? away + rnd(-0.7, 0.7) : fromHome > KIWI.range * 0.7 ? homeward + rnd(-0.8, 0.8) : b.yaw + rnd(-1.6, 1.6) + (i > 6 ? Math.PI : 0);
      let d = rnd(2, 6);
      const sx = Math.sin(a), sz = Math.cos(a);
      const wall = this.v.rayHit(_v.set(b.pos.x, b.pos.y + 0.2, b.pos.z), new THREE.Vector3(sx, 0, sz), d + 0.4);
      if (wall) d = wall.distance - 0.4;
      if (d < 0.6) continue;
      let ok = 0, last = this.floorUnder(b.pos.x, b.pos.y, b.pos.z) ?? b.pos.y;
      for (let s = 0.35; s <= d + 0.01; s += 0.35) {
        const y = this.floorUnder(b.pos.x + sx * s, last, b.pos.z + sz * s);
        if (y === null || Math.abs(y - last) > 0.18 || Math.hypot(b.pos.x + sx * s - b.home.x, b.pos.z + sz * s - b.home.z) > KIWI.range) break;
        last = y; ok = s;
      }
      if (ok < 0.6) continue;
      b.target.set(b.pos.x + sx * ok, last, b.pos.z + sz * ok); b.state = 'walk'; b.dash = away !== undefined || Math.random() < 0.2; b.sample = 0; b.gy = undefined;
      b.act.fly.timeScale = b.dash ? 1.7 : 0.75;
      return;
    }
    this.kiwiPause(b, rnd(1, 3));
  }
  kiwiStep(b, dt, scare) {
    const near = scare && b.pos.distanceToSquared(scare) < 6;
    if (b.state === 'pause') {
      b.timer -= dt; b.peck += dt;
      // Probing the ground: the body tips forward and comes back up.
      b.pitch = 0.32 * Math.max(0, Math.sin(b.peck * 2.2)) ** 2 * (Math.sin(b.peck * 0.5) > -0.2 ? 1 : 0);
      if (near && !(b.shy > 0)) { b.shy = 3; this.kiwiGo(b, Math.atan2(b.pos.x - scare.x, b.pos.z - scare.z)); } // trots away from you
      else if (b.timer <= 0) this.kiwiGo(b);
      b.shy = Math.max(0, (b.shy || 0) - dt);
      return;
    }
    b.pitch *= Math.max(0, 1 - dt * 8);
    const sp = KIWI.speed * (b.dash ? 3.2 : 1), dx = b.target.x - b.pos.x, dz = b.target.z - b.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.08) { this.kiwiPause(b, rnd(1.5, 6)); return; }
    let want = Math.atan2(dx, dz) - b.yaw; if (want > Math.PI) want -= 2 * Math.PI; if (want < -Math.PI) want += 2 * Math.PI;
    b.yaw += want * Math.min(1, dt * 5);
    const step = Math.min(d, sp * dt);
    b.pos.x += Math.sin(b.yaw) * step; b.pos.z += Math.cos(b.yaw) * step;
    b.sample -= step;
    if (b.sample <= 0) { b.sample = 0.25; const y = this.floorUnder(b.pos.x, b.pos.y, b.pos.z); if (y === null || Math.abs(y - b.pos.y) > 0.25) { this.kiwiPause(b, rnd(0.5, 2)); return; } b.gy = y; }
    if (b.gy !== undefined) b.pos.y += (b.gy - b.pos.y) * Math.min(1, dt * 10);
  }

  update(dt) {
    // Whoever is near enough to startle a bird: the walker, or the camera.
    const scare = this.walk?.active ? this.walk.pos : this.v.camera.position;
    for (const k of this.kiwis) {
      if (k.item.fall || !k.item.node.visible) continue; // still dropping in, or being moved
      this.kiwiStep(k, dt, scare); k.mixer.update(dt); this.place(k);
    }
    if (!this.group.visible) return;
    for (const b of this.birds) {
      if (b.state === 'away') { b.timer -= dt; if (b.timer <= 0) { b.root.visible = true; b.pos.copy(this.airPoint(true)); b.dir.copy(this.centre).sub(b.pos).normalize(); this.fly(b); b.speed = b.K.speed; } continue; }
      if (b.state === 'perch') this.perchStep(b, dt, scare);
      else this.flyStep(b, dt);
      b.mixer.update(dt);
      if (b.state === 'perch' && b.wings) for (const w of b.wings) w.bone.quaternion.copy(w.rest).multiply(_q.setFromEuler(_e.set(0, w.side * 1.42 * b.fold, -0.42 * b.fold, 'YZX')));
    }
    // Ask for frames only while a bird can be seen (in view and near enough to be more than a speck); the
    // flocks keep flying either way.
    this.seeT = (this.seeT || 0) - dt;
    if (this.seeT <= 0) {
      this.seeT = 0.25;
      const cam = this.v.camera; cam.updateMatrixWorld();
      _frustum.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const seen = this.birds.some((b) => b.root.visible && b.pos.distanceTo(cam.position) < 70 && _frustum.containsPoint(b.pos));
      if (seen !== this.seen) { this.seen = seen; this.v.setAnimating('birds', seen); }
    }
  }
}
const _frustum = new THREE.Frustum(), _m4 = new THREE.Matrix4();
