// Cats: placed objects (Scene › Objects › Animals) that live around where they were put. Each one walks about,
// trots and sprints now and then, stops to look around, sits and washes itself, and settles down for a nap; it
// gets up and runs off when you come too close.
//
// Neither model came with usable movement — each holds a single short clip (one sitting and grooming, one
// standing and breathing) — so the movement is worked out here, every frame, on the cat's own skeleton:
//
//   - Footfalls belong to the ground, not to the body. When a paw goes down, the spot it landed on is kept in
//     world coordinates and the body travels over it, so paws never skate, turning on the spot shuffles the
//     feet, and every paw rests on the ground it is actually above — slopes and steps included.
//   - Three gaits, picked by speed: a lateral-sequence walk (left hind, left fore, right hind, right fore,
//     each hind paw landing in the print its fore paw just left), a diagonal trot, and a rotary gallop, which
//     is the order cats really use. Each has its own duty factor, stride, body bob, roll and back flexing.
//   - The body rides on its legs: hips and shoulders sit at the height of the ground their own paws stand on,
//     so the back pitches with a slope by itself, and the shoulder blades pump as the forelegs swing.
//   - Legs are solved from the paw upwards — the pastern aims at the shoulder or hip within the range a real
//     wrist or hock allows — so the limb rolls over a planted paw on its own rather than being keyframed.
//   - The tail is a spring chain in world space: it lags behind turns, swings as the cat gathers speed and
//     settles when it stops, over a resting shape that depends on what the cat is doing.
//   - The head is aimed at a point in the world, not at an angle on the body, so it stays level while the body
//     bobs under it, and it follows you about when you are close.
//
// Everything is worked out in the cat's own space: facing +Z, left +X, ground at y = 0.
import * as THREE from 'three';

// The two skeletons: which bones are which. A leg is [top, joint, joint, contact, ...paw bones to the toe]; the
// contact joint is the one the cat stands on (the knuckle), with the toes reaching forward from it.
export const RIGS = {
  black: {
    face: -Math.PI / 2, // the file has it facing +X
    pelvis: 'j_body',
    spine: ['j_spine_1', 'j_spine_2', 'j_spine_3', 'j_spine_4', 'j_neck_base'],
    front: [['j_l_humerous', 'j_l_elbow', 'j_l_wrist', 'j_l_palm', 'j_l_finger'], ['j_r_humerous', 'j_r_elbow', 'j_r_wrist', 'j_r_palm', 'j_r_finger']],
    hind: [['j_l_femur', 'j_l_knee', 'j_l_ankle', 'j_l_ball', 'j_l_toe'], ['j_r_femur', 'j_r_knee', 'j_r_ankle', 'j_r_ball', 'j_r_toe']],
    scap: ['j_l_scap', 'j_r_scap'], // shoulder blades: skin only, moved with the foreleg
    shoulderMove: 'self',           // the foreleg hangs off the spine, so the leg's own top bone is the one to shift
    tail: ['j_tail_1', 'j_tail_2', 'j_tail_3', 'j_tail_4', 'j_tail_5', 'j_tail_6'],
    neck: ['j_neck_base', 'j_neck_1', 'j_head'],
    look: [['j_l_ear', 'j_r_ear'], ['j_l_eye', 'j_r_eye']], gazeTilt: 0.95, // the ears-to-eyes line runs well below the gaze
    ears: ['j_l_ear', 'j_r_ear'],
    lids: ['j_l_upper_eyelid', 'j_r_upper_eyelid'], lidWay: 0.8,
    neckShare: 0.55, tailRoot: 0.55, flex: 1, archStand: -0.03, scapK: 1, lickPaw: true,
    sitHip: 0.16, sitFoot: 0.26, napHip: 0.17, napShoulder: 0.34,
  },
  bicolor: {
    face: 0,
    pelvis: 'Wolf_ROOTSHJnt',
    spine: ['Wolf_Spine_01SHJnt', 'Wolf_Spine_02SHJnt', 'Wolf_Spine_03SHJnt', 'Wolf_Spine_04SHJnt', 'Wolf_Spine_TopSHJnt'],
    front: [['Wolf_l_FrontLeg_HipSHJnt', 'Wolf_l_FrontLeg_KneeSHJnt', 'Wolf_l_FrontLeg_AnkleSHJnt', 'Wolf_l_FrontLeg_BallSHJnt', 'Wolf_l_FrontLeg_ToeSHJnt'],
      ['Wolf_r_FrontLeg_HipSHJnt', 'Wolf_r_FrontLeg_KneeSHJnt', 'Wolf_r_FrontLeg_AnkleSHJnt', 'Wolf_r_FrontLeg_BallSHJnt', 'Wolf_r_FrontLeg_ToeSHJnt']],
    hind: [['Wolf_l_HindLeg_HipSHJnt', 'Wolf_l_HindLeg_Knee1SHJnt', 'Wolf_l_HindLeg_Knee2SHJnt', 'Wolf_l_HindLeg_AnkleSHJnt', 'Wolf_l_HindLeg_BallSHJnt', 'Wolf_l_HindLeg_ToeSHJnt'],
      ['Wolf_r_HindLeg_HipSHJnt', 'Wolf_r_HindLeg_Knee1SHJnt', 'Wolf_r_HindLeg_Knee2SHJnt', 'Wolf_r_HindLeg_AnkleSHJnt', 'Wolf_r_HindLeg_BallSHJnt', 'Wolf_r_HindLeg_ToeSHJnt']],
    shoulderMove: 'parent',         // the foreleg hangs off a collarbone: shift that and the blade skin comes too
    tail: ['Wolf_Tail_01_02SHJnt', 'Wolf_Tail_01_03SHJnt', 'Wolf_Tail_01_04SHJnt', 'Wolf_Tail_01_05SHJnt'],
    neck: ['Wolf_Neck_01SHJnt', 'Wolf_Neck_02SHJnt', 'Wolf_Neck_TopSHJnt'],
    look: [['Wolf_Neck_TopSHJnt'], ['Wolf_Head_JawSHJnt']], gazeTilt: 0.8,
    ears: [], lids: [], lidWay: 0,
    neckShare: 0.3, tailRoot: 0.45, flex: 0.45, archStand: 0.02, scapK: 0.45, lickPaw: false, // its shoulder skin tears if the paw comes up to the mouth // its back skin creases if it bends much
    sitHip: 0.20, sitFoot: 0.14, napHip: 0.22, napShoulder: 0.30,
  },
};

// Bones are found by name without the numbers the exporter added ("j_body_00_12" is j_body).
export function findBone(root, name) {
  const re = new RegExp('^' + name + '(_\\d+)*$');
  let hit = null; root.traverse((o) => { if (!hit && o.isBone && re.test(o.name)) hit = o; });
  return hit;
}
// How long the front leg is, shoulder to paw, in the file's units: sets the size (a cat's is about 23 cm).
export function frontReach(root, rig) {
  root.updateMatrixWorld(true);
  const p = rig.front[0].slice(0, 4).map((n) => findBone(root, n).getWorldPosition(new THREE.Vector3()));
  return p[0].distanceTo(p[1]) + p[1].distanceTo(p[2]) + p[2].distanceTo(p[3]);
}

// Speeds (m/s) and how far from home a cat strays (m).
const CAT = { walk: 0.45, trot: 1.1, sprint: 2.3, range: 10 };
// The three gaits. `off` is where in the stride each paw plants, as [fore left, fore right, hind left, hind
// right]: the walk puts them down one at a time on alternating sides, the trot in diagonal pairs, the gallop
// in a rotary loop (left hind, right hind, right fore, left fore). `duty` is the share of the stride a paw
// spends on the ground, `stride` its length in front legs, `bob` how many times the body rises per stride.
const GAITS = {
  walk:   { off: [0.25, 0.75, 0.00, 0.50], duty: 0.72, stride: 1.10, lift: 0.17, bob: 4, bobA: 0.013, roll: 0.055, sway: 0.085, flex: 0.05, reg: 0.8, scap: 0.9 },
  trot:   { off: [0.00, 0.50, 0.50, 0.00], duty: 0.46, stride: 1.80, lift: 0.26, bob: 2, bobA: 0.034, roll: 0.018, sway: 0.03, flex: 0.10, reg: 0.35, scap: 1.3 },
  gallop: { off: [0.62, 0.52, 0.00, 0.10], duty: 0.33, stride: 2.85, lift: 0.34, bob: 1, bobA: 0.085, roll: 0.0, sway: 0.0, flex: 0.34, reg: 0, scap: 1.25 },
};
const DOWN = new THREE.Vector3(0, -1, 0);
const rnd = (a, b) => a + Math.random() * (b - a);
const ease = (x) => x * x * (3 - 2 * x);
const lerp = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const wrapPi = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
// The shortest way round a 0..1 cycle, for easing one gait's footfall timing into another's.
const wrap1 = (a) => a - Math.round(a);
const damp = (cur, want, rate, dt) => cur + (want - cur) * (1 - Math.exp(-rate * dt));

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _v = new THREE.Vector3(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _w = new THREE.Vector3();
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _wq = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _tq = new THREE.Quaternion(), _ta = new THREE.Vector3();
const ID = new THREE.Quaternion();

// Turn a bone so the point now at `from` (world) ends up on the line towards `to` (world). Its children follow.
function aim(bone, from, to, weight = 1) {
  bone.matrixWorld.decompose(_p, _wq, _s);
  _c.subVectors(from, _p); _d.subVectors(to, _p);
  if (_c.lengthSq() < 1e-12 || _d.lengthSq() < 1e-12) return;
  _q.setFromUnitVectors(_c.normalize(), _d.normalize());
  if (weight < 1) _q.slerp(ID, 1 - weight);
  bone.parent.matrixWorld.decompose(_a, _pq, _s);
  bone.quaternion.copy(_pq.invert()).multiply(_q).multiply(_wq);
  bone.updateMatrixWorld(true);
}
// Turn a bone about a world axis, keeping where it sits.
function twist(bone, axisWorld, angle) {
  if (!angle) return;
  _tq.setFromAxisAngle(_ta.copy(axisWorld).normalize(), angle);
  bone.matrixWorld.decompose(_p, _wq, _s); bone.parent.matrixWorld.decompose(_b, _pq, _s);
  bone.quaternion.copy(_pq.invert()).multiply(_tq).multiply(_wq);
  bone.updateMatrixWorld(true);
}
// Turn a bone by `turn` (given in the cat's own space), keeping where it sits.
function spin(bone, turn, moverQ) {
  _q2.copy(moverQ).multiply(turn).multiply(_q.copy(moverQ).invert());
  bone.matrixWorld.decompose(_p, _wq, _s); bone.parent.matrixWorld.decompose(_a, _pq, _s);
  bone.quaternion.copy(_pq.invert()).multiply(_q2).multiply(_wq);
  bone.updateMatrixWorld(true);
}

export class Cats {
  constructor(viewer, walk) {
    this.v = viewer; this.walk = walk; this.cats = []; this.props = null;
    this.frustum = new THREE.Frustum(); this.sph = new THREE.Sphere();
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
  }

  setProps(props) {
    this.props = props;
    props.addEventListener('change', () => this.sync());
    this.v.addEventListener('model', () => { this.cats = []; setTimeout(() => this.sync(), 0); });
  }
  sync() {
    const P = this.props, items = P.items.filter((i) => i.asset.rig);
    this.cats = this.cats.filter((c) => items.includes(c.item));
    for (const it of items) {
      if (this.cats.some((c) => c.item === it)) continue;
      const c = this.bind(it); if (c) this.cats.push(c);
    }
    for (const c of this.cats) {
      const home = P.worldPos(c.item);
      if (home.distanceToSquared(c.home) > 4e-4 || c.yaw0 !== c.item.yaw) {
        c.home.copy(home); c.yaw0 = c.item.yaw; c.pos.copy(home); c.yaw = c.item.yaw;
        c.speed = 0; c.turn = 0; this.reset(c); this.stand(c, rnd(1, 3)); this.place(c);
      }
    }
    if (!this.cats.length) this.v.setAnimating('cats', false);
  }

  // ---------- learning the skeleton ----------
  bind(item) {
    const mover = item.node.getObjectByName('mover'), rig = item.asset.rig && RIGS[item.asset.rig];
    if (!mover || !rig) return null;
    const B = (n) => findBone(mover, n);
    const pelvis = B(rig.pelvis), spine = rig.spine.map(B), neck = rig.neck.map(B), tail = rig.tail.map(B);
    const look = rig.look.map((g) => g.map(B));
    const legs = [...rig.front.map((l, i) => ({ front: true, side: i ? -1 : 1, b: l.map(B) })),
      ...rig.hind.map((l, i) => ({ front: false, side: i ? -1 : 1, b: l.map(B) }))];
    const must = [pelvis, ...spine, ...neck, ...tail, ...look.flat(), ...legs.flatMap((l) => l.b)];
    if (must.some((x) => !x)) { console.warn('Cat skeleton not recognised'); return null; }
    const scap = (rig.scap || []).map(B).filter(Boolean), ears = (rig.ears || []).map(B).filter(Boolean);
    const lids = (rig.lids || []).map(B).filter(Boolean);

    const bones = { pelvis, spine, neck, tail, look, ears, lids, scap, head: neck[neck.length - 1] };
    const all = new Set([pelvis, ...spine, ...neck, ...tail, ...ears, ...lids, ...scap, ...legs.flatMap((l) => l.b)]);
    for (const l of legs) if (l.b[0].parent?.isBone) all.add(l.b[0].parent);
    // A cat that has been walked about already has its bones where the last frame left them, and the same
    // object can be bound again when the building is reloaded, so the model goes back to how it was built
    // before anything is measured off it. The first binding is what records that.
    const U = BUILT.get(mover) || {};
    BUILT.set(mover, U);
    if (U.catRest) for (const [b, p, q] of U.catRest) { b.position.copy(p); b.quaternion.copy(q); }
    mover.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(mover.matrixWorld).invert();
    const at = (b) => b.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
    // Put the cat's own middle over the spot it was placed on. The template centres the model on its bounding
    // box, and a curled tail or a raised paw pulls that box sideways, which would set the cat down beside its
    // own mark and leave its legs skewed against its back.
    if (U.catCx === undefined) {
      const skin = mover.getObjectByName('body') || mover.children[0];
      const cx = legs.reduce((s, l) => s + at(l.b[0]).x, 0) / 4;
      if (skin && Math.abs(cx) > 1e-5) { skin.position.x -= cx; mover.updateMatrixWorld(true); inv.copy(mover.matrixWorld).invert(); }
      U.catCx = cx;
    }
    const rest = U.catRest || (U.catRest = [...all].map((b) => [b, b.position.clone(), b.quaternion.clone()]));

    for (const l of legs) {
      const p = l.b.map(at);
      l.len = [p[0].distanceTo(p[1]), p[1].distanceTo(p[2]), p[2].distanceTo(p[3])];
      l.reach = l.len[0] + l.len[1] + l.len[2];
      l.paw = p.slice(4).map((q, i) => q.distanceTo(p[3 + i]));
      l.tipOff = l.b[l.b.length - 1].worldToLocal(p[p.length - 1].clone().multiplyScalar(2).sub(p[p.length - 2]).applyMatrix4(mover.matrixWorld));
      l.cy = p[3].y;                       // how high the knuckle it stands on sits above the ground
      l.x = p[3].x;                        // how far out to the side the paw rests
      l.angMin = l.front ? 1.22 : 1.52; l.angMax = l.front ? 2.02 : 2.48;
      // which bones carry the shoulder blade: shifting these pumps the blade as the foreleg swings
      l.lift = l.front ? (rig.shoulderMove === 'parent' ? [l.b[0].parent] : [l.b[0], scap[l.side > 0 ? 0 : 1]].filter(Boolean)) : [];
      l.rest0 = l.lift.map((b) => b.position.clone());
      l.foot = new THREE.Vector3(); l.plant = new THREE.Vector3(); l.from = new THREE.Vector3(); l.land = new THREE.Vector3();
      l.gy = 0; l.down = true; l.swing = 0; l.ph = 0;
    }
    const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5);
    const S0 = mid(at(legs[0].b[0]), at(legs[1].b[0])), H0 = mid(at(legs[2].b[0]), at(legs[3].b[0]));
    // How long the back is when it is straight: the rest pose may be a curl, so the shoulder-to-hip line is
    // stretched by however much the spine is bent in the file.
    const sp = spine.map(at);
    const spineLen = sp.slice(1).map((q, i) => q.distanceTo(sp[i]));
    const arc = spineLen.reduce((a, b) => a + b, 0), chord = sp[0].distanceTo(sp[sp.length - 1]);
    const nk = neck.map(at), tl = tail.map(at);
    // how far along the back the forelegs hang, so the flexing can be kept behind them where it belongs
    let shT = 1, up = legs[0].b[0].parent, idx = -1;
    while (up && up.isBone) { const k = spine.indexOf(up); if (k >= 0) { idx = k; break; } up = up.parent; }
    if (idx > 0) shT = spineLen.slice(0, idx).reduce((a, b) => a + b, 0) / arc;

    // Which way the cat is looking when nothing is moved: the measured line between two head bones, tilted up
    // on to the true line of sight, written down in the head bone's own frame.
    const avg = (g) => g.reduce((s, b) => s.add(at(b)), new THREE.Vector3()).multiplyScalar(1 / g.length);
    const gaze = avg(look[1]).sub(avg(look[0])).normalize().applyAxisAngle(new THREE.Vector3(1, 0, 0), -rig.gazeTilt);
    // decomposed, not read straight off the matrix: the model carries a scale, which would otherwise come out
    // as part of the rotation and throw the whole head off
    const headQ = new THREE.Quaternion();
    _m.multiplyMatrices(inv, bones.head.matrixWorld).decompose(new THREE.Vector3(), headQ, new THREE.Vector3());

    const c = {
      item, mover, rig, bones, legs, rest, inv: new THREE.Matrix4(), scale: 1,
      Rf: legs[0].reach, Rh: legs[2].reach, body: S0.distanceTo(H0) * (chord > 1e-6 ? arc / chord : 1),
      hipZ0: H0.z, shZ0: S0.z,
      spineLen, shT, neckLen: nk.slice(1).map((q, i) => q.distanceTo(nk[i])),
      tailLen: tl.slice(1).map((q, i) => q.distanceTo(tl[i])),
      tailTip: tail[tail.length - 1].worldToLocal(tl[tl.length - 1].clone().multiplyScalar(2).sub(tl[tl.length - 2]).applyMatrix4(mover.matrixWorld)),
      gazeLocal: gaze.applyQuaternion(headQ.invert()),
      pos: new THREE.Vector3(), home: new THREE.Vector3(1e9, 0, 0), target: new THREE.Vector3(),
      yaw: item.yaw, yaw0: item.yaw, speed: 0, want: 0, turn: 0, phase: 0, t: rnd(0, 60),
      off: GAITS.walk.off.slice(), gait: 'walk', mix: 0,
      state: 'idle', timer: 2, sit: 0, nap: 0, groom: 0, groomSide: 1, stretch: 0, shy: 0, hurry: 0,
      lastFore: [new THREE.Vector3(), new THREE.Vector3()],
      gaze: new THREE.Vector3(), gazeTo: new THREE.Vector3(), gazeT: 0, lid: 0, blink: rnd(1, 5),
      ear: [0, 0], earT: rnd(1, 4), flickT: rnd(2, 8),
      tailP: tl.map(() => new THREE.Vector3()), tailV: tl.map(() => new THREE.Vector3()), tailReady: false,
      bend: 0, arch: 0, lean: 0, sway: 0, roll: 0, bobP: 0,
      side: Math.random() < 0.5 ? 1 : -1,
    };
    c.tailLen.push(c.tailLen[c.tailLen.length - 1] * 0.8);
    return c;
  }

  // Everything back where it started, so a cat that was picked up and put down does not keep an old stride.
  reset(c) {
    c.phase = 0; c.sit = 0; c.nap = 0; c.groom = 0; c.stretch = 0; c.tailReady = false;
    for (const l of c.legs) { l.down = true; l.swing = 0; }
    c.footReady = false;
  }

  // Put the body where the cat is (the placed object itself stays at home).
  place(c) {
    const node = c.item.node; node.updateMatrixWorld(true);
    c.mover.position.copy(node.worldToLocal(_v.copy(c.pos)));
    c.mover.rotation.set(0, c.yaw - c.item.yaw, 0);
    c.mover.updateMatrixWorld(true);
    c.inv.copy(c.mover.matrixWorld).invert();
    c.scale = Math.abs(node.getWorldScale(_s).x) || 1;
  }
  // The floor under a point, from about a cat's height: any surface it could step on, indoors or out.
  floorUnder(x, y, z) {
    const h = this.v.rayHit(_v.set(x, y + 0.4, z), DOWN, 1.0);
    if (!h) return null;
    const m = [].concat(h.object.material)[h.face?.materialIndex ?? 0] || [].concat(h.object.material)[0];
    if (m && (m.userData.waterOn || m.transmission > 0)) return null; // cats keep out of the pool
    return h.point.y;
  }

  // ---------- what it decides to do ----------
  stand(c, t) { c.state = 'idle'; c.timer = t; c.want = 0; }
  sitDown(c) { c.state = 'sit'; c.timer = rnd(8, 26); c.want = 0; c.groomT = rnd(2, 7); }
  lieDown(c) { c.state = 'nap'; c.timer = rnd(30, 90); c.want = 0; c.groom = 0; }
  // A cat that has just got up stretches: chest down, rump up, forelegs reaching, then a shake.
  stretchOut(c) { c.state = 'stretch'; c.timer = 3.2; c.want = 0; c.groom = 0; }

  go(c, away, speed) {
    const fromHome = Math.hypot(c.pos.x - c.home.x, c.pos.z - c.home.z);
    const homeward = Math.atan2(c.home.x - c.pos.x, c.home.z - c.pos.z);
    const v = speed || (Math.random() < 0.72 ? CAT.walk : Math.random() < 0.7 ? CAT.trot : CAT.sprint);
    const far = v > CAT.walk * 1.5;
    for (let i = 0; i < 14; i++) {
      const a = away !== undefined && i < 5 ? away + rnd(-0.6, 0.6)
        : fromHome > CAT.range * 0.7 ? homeward + rnd(-0.8, 0.8)
          : c.yaw + rnd(-1.9, 1.9) + (i > 7 ? Math.PI : 0);
      let d = far ? rnd(4, 9) : rnd(1.2, 5.5);
      const sx = Math.sin(a), sz = Math.cos(a);
      const wall = this.v.rayHit(_v.set(c.pos.x, c.pos.y + 0.14, c.pos.z), _b.set(sx, 0, sz), d + 0.4);
      if (wall) d = wall.distance - 0.4;
      if (d < 0.7) continue;
      let ok = 0, last = this.floorUnder(c.pos.x, c.pos.y, c.pos.z) ?? c.pos.y;
      for (let s = 0.3; s <= d + 0.01; s += 0.3) {
        const y = this.floorUnder(c.pos.x + sx * s, last, c.pos.z + sz * s);
        if (y === null || Math.abs(y - last) > 0.2 || Math.hypot(c.pos.x + sx * s - c.home.x, c.pos.z + sz * s - c.home.z) > CAT.range) break;
        last = y; ok = s;
      }
      if (ok < 0.7) continue;
      c.target.set(c.pos.x + sx * ok, last, c.pos.z + sz * ok);
      c.state = 'move'; c.want = v;
      return true;
    }
    return false;
  }

  think(c, dt, scare) {
    c.timer -= dt;
    if (scare && c.state !== 'move' && !(c.shy > 0)) {
      const d = Math.hypot(c.pos.x - scare.x, c.pos.z - scare.z);
      if (d < 1.6 && Math.abs(c.pos.y - scare.y) < 2) { // up at once and away from you
        c.shy = 5; c.groom = 0; c.gazeT = 0;
        if (!this.go(c, Math.atan2(c.pos.x - scare.x, c.pos.z - scare.z), CAT.sprint)) this.stand(c, 1.2);
        return;
      }
    }
    c.shy = Math.max(0, c.shy - dt);
    if (c.state === 'move' || c.timer > 0) return;
    if (c.state === 'idle') {
      const r = Math.random();
      if (r < 0.58) { if (!this.go(c)) this.stand(c, rnd(1, 3)); }
      else if (r < 0.80) this.sitDown(c);
      else this.stand(c, rnd(2.5, 6));           // stays put a while, looking about
    } else if (c.state === 'sit') {
      if (Math.random() < 0.45) this.lieDown(c); else this.stand(c, rnd(0.8, 2.5));
    } else if (c.state === 'nap') {
      this.stretchOut(c);
    } else if (c.state === 'stretch') {
      if (Math.random() < 0.4) this.sitDown(c); else this.stand(c, rnd(0.5, 1.5));
    }
  }
  // Small things it does while it is not going anywhere: washing itself, a tail flick, an ear turn, a blink.
  fidget(c, dt) {
    if (c.state === 'sit' && c.timer > 3) {
      c.groomT -= dt;
      if (c.groomT <= 0) {
        if (c.groom > 0.5) { c.groom = 0; c.groomT = rnd(4, 11); }
        else { c.groom = 1; c.groomT = rnd(2.5, 6); c.groomSide = Math.random() < 0.5 ? 1 : -1; c.groomFace = Math.random() < 0.45; }
      }
    } else c.groom = 0;
  }

  // ---------- where the body goes ----------
  locomote(c, dt) {
    const sc = c.scale;
    const up = c.sit < 0.06 && c.nap < 0.06 && c.stretch < 0.06; // on its feet, so it may travel
    let want = 0; c.turnRate = 0;
    if (c.state === 'move' && up) {
      const dx = c.target.x - c.pos.x, dz = c.target.z - c.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.12) this.stand(c, c.want > CAT.walk * 1.6 ? rnd(0.6, 2) : rnd(1.5, 5));
      else {
        const off = wrapPi(Math.atan2(dx, dz) - c.yaw);
        // a cat leans into a turn and takes it wider the faster it is going
        c.turnRate = clamp(off * (c.speed > 1.5 ? 2.5 : c.speed > 0.7 ? 3.6 : 4.6), -4.5, 4.5);
        c.yaw += c.turnRate * dt;
        want = c.want * Math.max(0.22, Math.cos(Math.min(1.5, Math.abs(off))))
          * Math.min(1, d / (c.want > 1 ? 1.8 : 0.5) + 0.2);
      }
    }
    const was = c.speed;
    c.speed = damp(c.speed, want, want > c.speed ? (c.want > 1.5 ? 5.5 : 3.4) : 4.2, dt);
    if (c.speed < 0.005 && want === 0) c.speed = 0;
    c.accel = damp(c.accel || 0, dt > 1e-4 ? (c.speed - was) / dt : 0, 9, dt);
    const step = c.speed * sc * dt;
    if (step > 0) {
      const nx = c.pos.x + Math.sin(c.yaw) * step, nz = c.pos.z + Math.cos(c.yaw) * step;
      c.sample = (c.sample || 0) - step;
      if (c.sample <= 0) {
        c.sample = 0.2;
        const y = this.floorUnder(nx, c.pos.y, nz);
        if (y === null || Math.abs(y - c.pos.y) > 0.25) { this.stand(c, rnd(0.5, 2)); return; }
        c.gy = y;
      }
      c.pos.x = nx; c.pos.z = nz;
    }
    if (c.gy !== undefined) c.pos.y = damp(c.pos.y, c.gy, 10, dt);
    // how long each posture has been coming on: sitting takes about a second, jumping up is quicker
    const k = c.shy > 0 ? 4.2 : 1.5;
    c.sit = damp(c.sit, c.state === 'sit' || c.state === 'nap' ? 1 : 0, k, dt);
    c.nap = damp(c.nap, c.state === 'nap' ? 1 : 0, c.shy > 0 ? 4 : 1.0, dt);
    const st = c.state === 'stretch' ? clamp(Math.min(c.timer / 0.7, (3.2 - c.timer) / 0.5), 0, 1) : 0;
    c.stretch = damp(c.stretch, st, 5, dt);
    c.bend = damp(c.bend, clamp(c.turnRate * 0.12, -0.5, 0.5), 5, dt);
    c.lean = damp(c.lean, clamp(c.accel * 0.035, -0.12, 0.2), 6, dt);
  }

  // The spot each paw would rest on if the cat simply stood where it is.
  neutral(l, c, out) {
    const sc = c.scale;
    const nz = (l.front ? 0.5 * c.body - 0.02 * c.Rf : -0.5 * c.body + 0.05 * c.Rh) * sc;
    const F = Math.sin(c.yaw), Fz = Math.cos(c.yaw), Lx = Math.cos(c.yaw), Lz = -Math.sin(c.yaw);
    const tx = l.x * sc;
    out.set(c.pos.x + F * nz + Lx * tx, c.pos.y, c.pos.z + Fz * nz + Lz * tx);
    const gy = this.floorUnder(out.x, c.pos.y, out.z);
    out.y = gy === null ? c.pos.y : gy;
    return out;
  }
  replant(c) {
    for (const l of c.legs) { this.neutral(l, c, l.plant); l.land.copy(l.plant); l.foot.copy(l.plant); l.gy = l.plant.y; l.down = true; l.swing = 0; }
    c.footReady = true;
  }
  // Where a paw now swinging will come down: ahead of where the body will have got to by then.
  landing(c, l, freq) {
    const sc = c.scale, swingT = (1 - c.gp.duty) / Math.max(freq, 0.45);
    const yaw = c.yaw + c.turnRate * swingT * 0.5;
    const px = c.pos.x + Math.sin(c.yaw) * c.speed * sc * swingT, pz = c.pos.z + Math.cos(c.yaw) * c.speed * sc * swingT;
    // a planted paw slides back under the cat only for the share of the stride it is on the ground, so that,
    // not the whole stride, is how far ahead of neutral it comes down
    const reach = c.gp.stride * c.gp.duty * 0.5 * c.Rf * sc;
    const nz = (l.front ? 0.5 * c.body - 0.02 * c.Rf : -0.5 * c.body + 0.05 * c.Rh) * sc + reach;
    // the faster it goes the narrower it tracks, until it is almost walking along a line
    const tx = l.x * sc * lerp(1, 0.45, clamp((c.speed - 0.35) / 1.7, 0, 1));
    const F = Math.sin(yaw), Fz = Math.cos(yaw), Lx = Math.cos(yaw), Lz = -Math.sin(yaw);
    l.land.set(px + F * nz + Lx * tx, c.pos.y, pz + Fz * nz + Lz * tx);
    // A walking cat sets each hind paw down in the print its fore paw has just left. How near it gets depends
    // on whether its body length and stride happen to line up, so the paw is only drawn towards the print, and
    // never far enough to ask the leg for more than it has.
    if (!l.front && c.gp.reg > 0.05) {
      const print = c.lastFore[l.side > 0 ? 0 : 1];
      if (print.lengthSq() > 1e-6) {
        _rg.copy(print).sub(l.land); _rg.y = 0;
        const lim = 0.3 * c.Rh * sc, d = _rg.length();
        if (d > 1e-6) l.land.addScaledVector(_rg, c.gp.reg * Math.min(1, lim / d));
      }
    }
    const gy = this.floorUnder(l.land.x, c.pos.y, l.land.z);
    l.land.y = gy === null ? c.pos.y : gy;
  }

  // ---------- the stride ----------
  feet(c, dt) {
    if (!c.gp) c.gp = { ...GAITS.walk };
    if (!c.footReady) this.replant(c);
    const v = c.speed;
    // which gait, with a gap between changing up and changing down so it does not flutter at the boundary
    if (c.gait === 'walk') { if (v > 0.74) c.gait = 'trot'; }
    else if (c.gait === 'trot') { if (v < 0.58) c.gait = 'walk'; else if (v > 1.8) c.gait = 'gallop'; }
    else if (v < 1.5) c.gait = 'trot';
    const G = GAITS[c.gait], g = c.gp, r = 1 - Math.exp(-7 * dt);
    for (const k of ['duty', 'stride', 'lift', 'bob', 'bobA', 'roll', 'sway', 'flex', 'reg', 'scap']) g[k] += (G[k] - g[k]) * r;
    for (let i = 0; i < 4; i++) c.off[i] = (c.off[i] + wrap1(G.off[i] - c.off[i]) * r + 1) % 1;

    const stride = Math.max(0.05, g.stride * c.Rf * c.scale);
    const freq = v > 0.03 ? Math.max(v / stride, 0.55) : (Math.abs(c.turnRate) > 0.35 ? Math.abs(c.turnRate) * 0.3 : 0);
    c.freq = freq;
    c.phase = (c.phase + freq * dt) % 1;
    const sc = c.scale, move = Math.min(1, v / 0.09);
    for (let i = 0; i < 4; i++) {
      const l = c.legs[i], ph = (c.phase - c.off[i] + 1) % 1;
      l.ph = ph;
      const down = ph < g.duty;
      if (down !== l.down) {
        if (down) { l.plant.copy(l.land); l.gy = l.land.y; }
        else { l.from.copy(l.plant); if (l.front) c.lastFore[l.side > 0 ? 0 : 1].copy(l.plant); this.landing(c, l, freq); }
        l.down = down;
      }
      if (down) { l.foot.copy(l.plant); l.swing = 0; }
      else {
        const s = clamp((ph - g.duty) / Math.max(1e-3, 1 - g.duty), 0, 1);
        l.swing = Math.sin(Math.PI * s);
        l.foot.lerpVectors(l.from, l.land, ease(s));
        // the paw comes up sharply and reaches out flat: the high point is early in the swing
        l.foot.y += Math.sin(Math.PI * Math.pow(s, 0.72)) * g.lift * (l.front ? c.Rf : c.Rh) * sc * move;
      }
    }
  }

  // ---------- what the body should look like this frame ----------
  // Everything below is worked out in the cat's own space: facing +Z, left +X, ground at y = 0.
  pose(c, dt) {
    const sc = c.scale, Rf = c.Rf, Rh = c.Rh, g = c.gp, inv = c.inv;
    const sit = ease(clamp(c.sit, 0, 1)), nap = ease(clamp(c.nap, 0, 1)), str = ease(clamp(c.stretch, 0, 1));
    const R = c.rig, move = Math.min(1, c.speed / 0.09);
    const run = clamp((c.speed - 1.5) / 1.2, 0, 1); // how far into a gallop it is
    c.t += dt;
    const up = (y) => (y - c.pos.y) / sc;           // a height in the world, as a height in the cat's own space
    const gF = up((c.legs[0].gy + c.legs[1].gy) / 2), gH = up((c.legs[2].gy + c.legs[3].gy) / 2);
    const turn = 2 * Math.PI * c.phase;

    // Body: hips and shoulders ride over the ground their own paws stand on, so the back follows a slope by
    // itself. The gallop drops the whole cat lower and swings it through a bigger rise and fall.
    const bob = g.bobA * Rf * Math.cos(g.bob * turn) * move;
    const breathe = 0.009 * Rf * Math.sin(c.t * 2 * Math.PI * lerp(0.42, 0.24, nap)) * (1 - move * 0.7);
    let shY = gF + lerp(0.985, 0.945, run) * Rf + bob + breathe + c.lean * 0.06 * Rf;
    let hipY = gH + lerp(1.005, 0.955, run) * Rf + bob * 0.8 + breathe * 0.35 - c.lean * 0.10 * Rf;
    // sitting, lying and stretching pull it out of the standing shape
    shY = lerp(lerp(lerp(shY, gF + 1.0 * Rf, sit), gF + R.napShoulder * Rf, nap), gF + 0.5 * Rf, str);
    hipY = lerp(lerp(lerp(hipY, gH + R.sitHip * Rh, sit), gH + R.napHip * Rh, nap), gH + 1.02 * Rf, str);

    // The back shortens as the cat folds up, because the spine curls rather than staying in a line; it
    // lengthens as the cat stretches.
    const bodyL = c.body * lerp(lerp(lerp(1, 0.84, sit), 0.88, nap), 1.07, str);
    const pitch = Math.asin(clamp((shY - hipY) / bodyL, -0.75, 0.98));
    const hz = -0.5 * bodyL * Math.cos(pitch) + lerp(lerp(0, -0.17 * bodyL, sit), -0.1 * bodyL, nap);
    // rolls with the stride and leans into a turn, and the hips swing a little behind the shoulders
    const sway = g.sway * Rf * Math.sin(turn - 0.5) * move * (1 - Math.max(sit, nap));
    // across a slope the body leans downhill, which is what lets the lower pair of legs still reach the ground
    const gL = (c.legs[0].gy + c.legs[2].gy) / 2, gR = (c.legs[1].gy + c.legs[3].gy) / 2;
    const track = (Math.abs(c.legs[0].x) + Math.abs(c.legs[1].x)) * sc;
    const cross = clamp(Math.atan2(gL - gR, Math.max(1e-3, track)) * 0.7, -0.4, 0.4);
    c.roll = damp(c.roll, cross + (g.roll * Math.sin(turn) * move - clamp(c.turnRate * c.speed * 0.055, -0.3, 0.3)) * (1 - Math.max(sit, nap)), 12, dt);
    const H = c.H || (c.H = new THREE.Vector3()), S = c.S || (c.S = new THREE.Vector3());
    H.set(-sway * 0.6, hipY, hz);
    S.set(sway, hipY + bodyL * Math.sin(pitch), hz + bodyL * Math.cos(pitch));

    // Back: a gentle rise standing, gathering and stretching through a gallop, rounder sitting, bent sideways
    // into a turn. The model's own skin limits how far it can go before it creases.
    const flexWave = -g.flex * Math.sin(2 * Math.PI * (c.phase - 0.12)) * move;
    c.arch = damp(c.arch, lerp(R.archStand, flexWave * R.flex, run) + (0.42 * sit * (1 - nap) + 0.04 * nap + 0.45 * str) * R.flex, 10, dt);

    // Legs. Each paw is already standing somewhere in the world; sitting and lying fold them out of that.
    for (const l of c.legs) {
      const top = l.front ? S : H, reach = l.front ? Rf : Rh;
      const f = l.local || (l.local = new THREE.Vector3());
      f.copy(l.foot).applyMatrix4(inv); f.y += l.cy;
      let ang = 0, over = 0;                                   // a pastern angle to force, and how much of it
      if (sit > 0.01 || nap > 0.01 || str > 0.01) {
        const sx = l.x * lerp(0.9, 0.72, Math.max(sit, nap));
        if (l.front) {
          // sitting: forelegs straight down under the chest. lying: paws out in front. stretching: far out.
          f.x = lerp(f.x, sx, Math.max(sit, str));
          f.z = lerp(lerp(lerp(f.z, S.z - 0.02 * Rf, sit), S.z + 0.26 * Rf, nap), S.z + 0.78 * Rf, str);
          f.y = lerp(f.y, gF + l.cy, Math.max(sit, nap, str));
          ang = lerp(lerp(lerp(0, 1.62, sit), 2.95, nap), 2.75, str); over = Math.max(sit, nap, str);
        } else {
          // hocks folded to the ground with the metatarsals lying flat, paws tucked in under the hips
          f.x = lerp(f.x, sx, Math.max(sit, str) * 0.8);
          f.z = lerp(f.z, H.z + R.sitFoot * Rh, Math.max(sit, nap));
          f.y = lerp(f.y, gH + l.cy, Math.max(sit, nap));
          ang = lerp(lerp(3.02, 3.08, nap), 1.9, str); over = Math.max(sit, nap, str * 0.5);
        }
      }
      // washing: one forepaw comes up to the mouth, on the skeletons whose shoulders can take it
      if (R.lickPaw && l.front && c.groom > 0.5 && sit > 0.6 && l.side === c.groomSide) {
        const lick = 0.5 + 0.5 * Math.sin(c.t * 4.4);
        const w = clamp(c.groomW || 0, 0, 1);
        f.x = lerp(f.x, S.x + l.side * 0.055 * Rf, w);
        f.y = lerp(f.y, S.y + (c.groomFace ? 0.42 : 0.22) * Rf + lick * 0.03 * Rf, w);
        f.z = lerp(f.z, S.z + (c.groomFace ? 0.22 : 0.15) * Rf, w);
        ang = lerp(ang, 1.1, w); over = Math.max(over, w);
      }
      l.ang = ang; l.over = over;
      // The shoulder blade travels with its own foreleg — forward as the paw reaches out, back as it pushes
      // off, dipping at both ends. That is where most of a cat's stride comes from, and it is worked out
      // before the reach below, because it is part of how far the leg can get.
      if (l.front) {
        const away = clamp((f.z - top.z) / Rf, -0.5, 0.5);
        l.off = (l.off || new THREE.Vector3()).set(0, -0.05 * Rf * Math.abs(away) + 0.012 * Rf * l.swing, 0.30 * Rf * away)
          .multiplyScalar(move * (1 - Math.max(sit, nap)) * g.scap * R.scapK);
      }
      const ox = l.off && l.front ? l.off.x : 0, oy = l.off && l.front ? l.off.y : 0, oz = l.off && l.front ? l.off.z : 0;
      // A paw that would still need a straight leg takes a shorter step rather than lifting off the ground,
      // so the cat stays planted even where the stride asks for more than the leg has.
      // the body's lean raises one side and drops the other, which is part of what each leg can reach
      const dx = f.x - top.x - ox, dy = f.y - top.y - oy - l.x * c.roll, dz = f.z - top.z - oz;
      const maxH = Math.sqrt(Math.max(1e-4, (reach * 0.98) ** 2 - dy * dy)), h = Math.hypot(dx, dz);
      if (h > maxH) {
        const k = maxH / h; f.x = top.x + ox + dx * k; f.z = top.z + oz + dz * k;
        if (l.down) { c.clampN = (c.clampN || 0) + 1; (c.clampL || (c.clampL = [0,0,0,0]))[c.legs.indexOf(l)]++; c.clampMax = Math.max(c.clampMax || 0, h - maxH); }
      }
    }
    // Where the head should sit, rather than what angle the neck should take: carried up and forward of the
    // shoulder standing, stretched out low at a gallop, up and back sitting, down on the paws asleep.
    const hd = c.headAt || (c.headAt = new THREE.Vector3());
    hd.set(S.x, S.y + lerp(0.46, 0.40, run) * Rf, S.z + lerp(0.38, 0.50, run) * Rf);
    if (sit > 0.01) hd.set(lerp(hd.x, S.x, sit), lerp(hd.y, S.y + 0.56 * Rf, sit), lerp(hd.z, S.z + 0.20 * Rf, sit));
    if (nap > 0.01) hd.set(lerp(hd.x, S.x, nap), lerp(hd.y, S.y + 0.10 * Rf, nap), lerp(hd.z, S.z + 0.34 * Rf, nap));
    if (str > 0.01) hd.set(lerp(hd.x, S.x, str), lerp(hd.y, S.y + 0.22 * Rf, str), lerp(hd.z, S.z + 0.42 * Rf, str));
    const gw2 = clamp(c.groomW || 0, 0, 1);
    if (gw2 > 0.01) { // washing: the head comes down to the paw, or round to the shoulder
      const pawL = c.legs[c.groomSide > 0 ? 0 : 1].local;
      if (R.lickPaw && pawL) hd.set(lerp(hd.x, pawL.x * 0.6, gw2), lerp(hd.y, pawL.y + 0.1 * Rf, gw2), lerp(hd.z, pawL.z - 0.02 * Rf, gw2));
      else hd.set(lerp(hd.x, S.x + c.groomSide * 0.42 * Rf, gw2), lerp(hd.y, S.y + 0.1 * Rf, gw2), lerp(hd.z, S.z + 0.05 * Rf, gw2));
    }
    c.w = c.w || {};
    c.w.sit = sit; c.w.nap = nap; c.w.str = str; c.w.run = run; c.w.move = move;
    this.gaze(c, dt, S, sit, nap, str);
  }

  // Where it is looking, as a point in the world: the head is aimed at that, so it stays level while the body
  // bobs under it. It follows you about when you are close, and keeps an eye out otherwise.
  gaze(c, dt, S, sit, nap, str) {
    const sc = c.scale, eye = _p.set(S.x, S.y + 0.42 * c.Rf, S.z + 0.30 * c.Rf).applyMatrix4(c.mover.matrixWorld);
    const F = _a.set(Math.sin(c.yaw), 0, Math.cos(c.yaw));
    const who = this.walk?.active ? this.walk.pos : null;
    const near = who && who.distanceToSquared(c.pos) < 20;
    c.gazeT -= dt;
    if (c.gazeT <= 0 || !c.gazeReady) {
      c.gazeReady = true;
      c.gazeT = near ? rnd(0.8, 2.4) : c.speed > 0.6 ? rnd(0.8, 2) : rnd(1.3, 4.5);
      if (near && Math.random() < 0.72) c.gazeTo.set(who.x, who.y + 1.5, who.z);    // watches you
      else {
        const a = c.yaw + (c.speed > 0.6 ? rnd(-0.35, 0.35) : rnd(-1.25, 1.25)) + (c.shy > 2 ? Math.PI : 0);
        const d = rnd(1.2, 4);
        c.gazeTo.set(c.pos.x + Math.sin(a) * d, c.pos.y + rnd(-0.1, 0.6) * d * 0.4, c.pos.z + Math.cos(a) * d);
      }
    }
    if (nap > 0.5) c.gazeTo.set(c.pos.x + F.x * 0.5, c.pos.y + 0.02, c.pos.z + F.z * 0.5);
    else if (c.groom > 0.5 && sit > 0.6) {
      // at the raised paw, or, where the paw stays down, round at its own shoulder and flank
      const l = c.legs[c.groomSide > 0 ? 0 : 1];
      if (c.rig.lickPaw && l.local) c.gazeTo.copy(l.local).applyMatrix4(c.mover.matrixWorld);
      else c.gazeTo.copy(_d.set(c.groomSide * 0.75 * c.Rf, 0.1 * c.Rf, -0.25 * c.Rf)).applyMatrix4(c.mover.matrixWorld);
    } else if (str > 0.3) c.gazeTo.set(c.pos.x + F.x * 1.2, c.pos.y + 0.05, c.pos.z + F.z * 1.2);
    // ease the line of sight round, and keep it within what a neck can do
    const wantDir = _b.copy(c.gazeTo).sub(eye);
    if (wantDir.lengthSq() < 1e-8) wantDir.copy(F);
    wantDir.normalize();
    if (!c.gaze.lengthSq()) c.gaze.copy(F);
    c.gaze.lerp(wantDir, 1 - Math.exp(-(near ? 7 : 4.5) * dt)).normalize();
    const side = _c.set(Math.cos(c.yaw), 0, -Math.sin(c.yaw));
    let yaw = Math.atan2(c.gaze.dot(side), c.gaze.dot(F)), pitchA = Math.asin(clamp(c.gaze.y, -1, 1));
    yaw = clamp(yaw, -1.25, 1.25); pitchA = clamp(pitchA, -0.95, 0.62);
    c.look = { yaw, pitch: pitchA, roll: -yaw * 0.13 };
    c.gaze.set(F.x * Math.cos(yaw) + side.x * Math.sin(yaw), 0, F.z * Math.cos(yaw) + side.z * Math.sin(yaw))
      .multiplyScalar(Math.cos(pitchA)); c.gaze.y = Math.sin(pitchA);

    // blinks, and eyes shut while asleep
    c.blink -= dt;
    if (c.blink <= 0) { c.blink = rnd(2.5, 9); c.blinkAt = 0.2; }
    let lid = 0;
    if (c.blinkAt > 0) { c.blinkAt -= dt; lid = Math.sin(Math.PI * clamp(1 - c.blinkAt / 0.2, 0, 1)); }
    c.lid = Math.max(nap * 0.95, sit * 0.12 * (0.5 + 0.5 * Math.sin(c.t * 0.3)), lid);
    // ears: a turn towards whatever it is looking at, the odd twitch, flattened when something startled it
    c.earT -= dt;
    if (c.earT <= 0) { c.earT = rnd(1.5, 6); c.earTw = rnd(0.12, 0.3) * (Math.random() < 0.5 ? 1 : -1); c.earWho = Math.random() < 0.5 ? 0 : 1; }
    const flat = clamp(c.shy / 5, 0, 1) * 0.55;
    for (let i = 0; i < 2; i++) {
      const tw = c.earT > 0.75 ? 0 : (c.earWho === i ? c.earTw * Math.sin(Math.PI * clamp((0.75 - c.earT) / 0.75, 0, 1)) : 0);
      c.ear[i] = damp(c.ear[i], -flat + tw + c.look.yaw * 0.12 * (i ? -1 : 1), 12, dt);
    }
    c.groomW = damp(c.groomW || 0, c.groom > 0.5 && sit > 0.6 ? 1 : 0, 3.5, dt);
  }

  // ---------- putting that on the bones ----------
  apply(c) {
    const { mover, bones, legs } = c, R = c.rig;
    for (const [b, p, q] of c.rest) { b.position.copy(p); b.quaternion.copy(q); }
    mover.updateMatrixWorld(true);
    const M = mover.matrixWorld, inv = c.inv;
    const W = (v) => _u1.copy(v).applyMatrix4(M);
    const gw = (b) => b.getWorldPosition(_u2);
    const loc = (b, out) => out.copy(b.getWorldPosition(_u3)).applyMatrix4(inv);
    const midW = (a, b, out) => out.copy(a.getWorldPosition(_u3)).add(b.getWorldPosition(_u4)).multiplyScalar(0.5);
    M.decompose(_u5, _mq, _msc);

    // Body: tip the line from hips to shoulders on to the slope it should have, roll it, then drop the whole
    // skeleton so the hip joints land where the legs want them.
    const pel = bones.pelvis, pp = pel.getWorldPosition(_u6);
    const axis = _u7.copy(c.S).sub(c.H).transformDirection(M);
    aim(pel, midW(legs[2].b[0], legs[3].b[0], _u8).negate().add(midW(legs[0].b[0], legs[1].b[0], _u9)).add(pp), _u10.copy(axis).add(pp));
    if (c.roll) twist(pel, _u7.copy(c.S).sub(c.H).transformDirection(M), c.roll);
    const h1 = midW(legs[2].b[0], legs[3].b[0], _u8);
    pel.parent.worldToLocal(_u10.copy(W(c.H))); pel.parent.worldToLocal(_u11.copy(h1));
    pel.position.add(_u10.sub(_u11)); pel.updateMatrixWorld(true);

    // Back: the spine bones laid along a curve from the hips towards the shoulders, bowed up by however much
    // the cat is arching and swept sideways into a turn.
    const sb = bones.spine, ns = sb.length, total = c.spineLen.reduce((a, b) => a + b, 0);
    const dir = _u12.copy(c.S).sub(c.H).normalize();
    const upv = _u13.set(0, dir.z, -dir.y).normalize();
    let run = 0;
    const p0 = loc(sb[0], _u14);
    for (let i = 0; i < ns - 1; i++) {
      run += c.spineLen[i];
      const t = run / total, bow = Math.sin(Math.PI * Math.min(1, t / c.shT));
      _u15.copy(p0).addScaledVector(dir, run).addScaledVector(upv, c.arch * total * 0.55 * bow);
      _u15.x += c.bend * total * 0.45 * bow;
      aim(sb[i], gw(sb[i + 1]), W(_u15));
    }

    // Neck: carried at a slope that suits what the cat is doing, turned part of the way towards whatever it is
    // looking at; the head then makes up the difference exactly, which is what keeps the gaze steady.
    const nk = bones.neck, share = R.neckShare, nn = nk.length - 1;
    const np = loc(nk[0], _u16);
    const nd = _u17.copy(c.headAt).sub(np);
    if (nd.lengthSq() < 1e-8) nd.set(0, 0.5, 1);
    nd.normalize();
    // tipped and turned part of the way towards whatever it is watching
    const nyaw = c.look.yaw * share, npitch = clamp(Math.asin(clamp(nd.y, -1, 1)) + c.look.pitch * share * 0.5, -0.7, 1.35);
    const nz0 = Math.atan2(nd.x, nd.z) + nyaw;
    nd.set(Math.sin(nz0) * Math.cos(npitch), Math.sin(npitch), Math.cos(nz0) * Math.cos(npitch));
    // The whole chain is swung round rather than straightened out, a share at each joint, so the neck keeps
    // the curve the model was built with instead of creasing where it meets the shoulders.
    _u18.copy(loc(bones.head, _u19)).sub(np);
    if (_u18.lengthSq() > 1e-10 && nn > 0) {
      _hq2.setFromUnitVectors(_u18.normalize(), nd);
      _hq3.identity().slerp(_hq2, 1 / nn);
      for (let i = 0; i < nn; i++) spin(nk[i], _hq3, _mq);
    }
    // Head: turned so its line of sight lands exactly on the point the cat is watching, plus a little tilt.
    const hb = bones.head;
    hb.matrixWorld.decompose(_u19, _hq, _u20);
    _u21.copy(c.gazeLocal).applyQuaternion(_hq).normalize();
    _u22.copy(c.gaze).normalize();
    _hq2.setFromUnitVectors(_u21, _u22);
    if (c.look.roll) _hq2.premultiply(_hq3.setFromAxisAngle(_u22, c.look.roll));
    hb.parent.matrixWorld.decompose(_u19, _hq4, _u20);
    hb.quaternion.copy(_hq4.invert()).multiply(_hq2).multiply(_hq);
    hb.updateMatrixWorld(true);
    for (let i = 0; i < bones.ears.length; i++) spin(bones.ears[i], _hq2.setFromEuler(_eu.set(c.ear[i] * 0.9, c.ear[i] * 0.5 * (i ? -1 : 1), 0, 'XYZ')), _mq);
    for (const lb of bones.lids) { lb.rotateX(R.lidWay * c.lid); lb.updateMatrixWorld(true); }

    // Shoulder blades ride with the forelegs, so set those before the legs are solved.
    let moved = false;
    for (const l of legs) {
      if (!l.off || !l.lift.length) continue;
      for (let i = 0; i < l.lift.length; i++) {
        const b = l.lift[i];
        b.parent.matrixWorld.decompose(_u19, _hq4, _u20);
        const rel = (_u20.x || 1) / (_msc.x || 1);
        _u21.copy(l.off).applyQuaternion(_hq2.copy(_hq4).invert().multiply(_mq));
        b.position.copy(l.rest0[i]).addScaledVector(_u21, 1 / rel);
      }
      moved = true;
    }
    if (moved) mover.updateMatrixWorld(true);

    // Legs, solved from the paw up.
    for (const l of legs) {
      const top = loc(l.b[0], _u23), C = l.local, [L1, L2, L3] = l.len;
      // The pastern leans towards the top of the leg, within the range a real wrist or hock allows, so a
      // planted paw rolls under the cat as it goes over instead of staying at one fixed angle.
      let ang = clamp(Math.atan2(top.y - C.y, top.z - C.z), l.angMin, l.angMax) + l.swing * (l.front ? 0.52 : 0.38);
      if (l.over > 0) ang = lerp(ang, l.ang, l.over);
      const K = _u24.set(lerp(C.x, top.x, 0.25), C.y + L3 * Math.sin(ang), C.z + L3 * Math.cos(ang));
      // two-joint reach to the wrist or hock, with the elbow kept pointing back and the stifle forward
      const dv = _u25.copy(K).sub(top);
      let d = dv.length();
      const dMin = Math.abs(L1 - L2) * 1.02 + 1e-5, dMax = (L1 + L2) * 0.998;
      if (d > dMax || d < dMin) { const k = clamp(d, dMin, dMax) / (d || 1e-6); dv.multiplyScalar(k); K.copy(top).add(dv); d = dv.length(); }
      dv.divideScalar(d || 1e-6);
      const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hgt = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      const pole = _u26.set(0, 0, l.front ? -1 : 1);
      pole.addScaledVector(dv, -pole.dot(dv));
      if (pole.lengthSq() < 1e-8) pole.set(0, 1, 0).addScaledVector(dv, -dv.y);
      pole.normalize();
      _u27.copy(top).addScaledVector(dv, a).addScaledVector(pole, hgt);
      aim(l.b[0], gw(l.b[1]), W(_u27));
      aim(l.b[1], gw(l.b[2]), W(K));
      aim(l.b[2], gw(l.b[3]), W(C));
      // toes: flat along the ground while the paw is down, curled under as it swings
      const curl = 0.2 + l.swing * (l.front ? 0.5 : 0.42);
      _u28.copy(C);
      for (let i = 0; i < l.paw.length; i++) {
        _u29.set(_u28.x, _u28.y - l.paw[i] * Math.sin(curl), _u28.z + l.paw[i] * Math.cos(curl));
        if (_u29.y < l.cy * 0.22) _u29.y = l.cy * 0.22;
        aim(l.b[3 + i], gw(l.b[4 + i]), W(_u29));
        _u28.copy(_u29);
      }
    }
  }

  // The tail: a chain of springs in world space pulled towards the shape the cat is holding it in, so it lags
  // behind a turn, swings as the cat gathers speed and settles of its own accord when it stops.
  tailStep(c, dt) {
    const tb = c.bones.tail, n = tb.length, M = c.mover.matrixWorld, sc = c.scale, w = c.w;
    while (c.tailP.length < n + 1) { c.tailP.push(new THREE.Vector3()); c.tailV.push(new THREE.Vector3()); }
    // resting shape: up and curling over at a walk, streaming out behind at a gallop, round the paws when it
    // is sitting or asleep, and straight up when something has just startled it
    const alarm = clamp((c.shy - 3) / 2, 0, 1);
    let pitch = lerp(lerp(0.78, 0.10, w.run), 1.3, alarm);
    let curl = lerp(-0.5, -0.1, w.run);
    let yaw = Math.sin(c.t * 1.15) * 0.22 + Math.sin(c.t * 0.43) * 0.13, bend = Math.sin(c.t * 1.6) * 0.07;
    const tuck = Math.max(w.sit, w.nap);
    if (tuck > 0.01) {
      pitch = lerp(pitch, lerp(-0.7, -0.9, w.nap), tuck); curl = lerp(curl, 0.12, tuck);
      yaw = lerp(yaw, 0.55 * c.side, tuck); bend = lerp(bend, 0.62 * c.side, tuck);
    }
    if (w.str > 0.01) { pitch = lerp(pitch, 1.15, w.str); curl = lerp(curl, -0.2, w.str); }
    // the odd flick of the tip while it is settled
    c.flickT -= dt;
    if (c.flickT <= 0) { c.flickT = rnd(3, 11); if (c.speed < 0.05) c.flick = 0.5; }
    if (c.flick > 0) { c.flick = Math.max(0, c.flick - dt); bend += Math.sin(c.flick * 26) * c.flick * 1.3; }

    const P = c.tailP, V = c.tailV;
    const targets = c.tailT || (c.tailT = []), rest = c.tailR || (c.tailR = []);
    while (targets.length < n + 1) targets.push(new THREE.Vector3());
    while (rest.length < n) rest.push(new THREE.Vector3());
    // where each joint would lie if nothing touched the tail, given how the body is standing
    for (let i = 0; i < n; i++) {
      const a = tb[i].getWorldPosition(_u2);
      const nx = i + 1 < n ? tb[i + 1].getWorldPosition(_u31) : tb[i].localToWorld(_u31.copy(c.tailTip));
      rest[i].copy(nx).sub(a).normalize();
    }
    P[0].copy(tb[0].getWorldPosition(_u2));
    targets[0].copy(P[0]);
    let tp = pitch, ty = yaw;
    for (let i = 0; i < n; i++) {
      _u30.set(Math.sin(ty) * Math.cos(tp), Math.sin(tp), Math.cos(ty) * Math.cos(tp)).transformDirection(M);
      // the joints nearest the rump carry the skin over it, so they take only part of the shape
      _u30.lerp(rest[i], 1 - lerp(c.rig.tailRoot, 1, n > 1 ? i / (n - 1) : 1)).normalize();
      targets[i + 1].copy(targets[i]).addScaledVector(_u30, c.tailLen[i] * sc);
      tp += curl / n * 2.4; ty += bend / n * 2.4;
    }
    if (!c.tailReady) { for (let i = 0; i <= n; i++) { P[i].copy(targets[i]); V[i].set(0, 0, 0); } c.tailReady = true; }
    const steps = Math.min(4, Math.max(1, Math.ceil(dt / 0.012))), h = dt / steps;
    const K = 230, DAMP = 7.5;
    for (let s = 0; s < steps; s++) {
      for (let i = 1; i <= n; i++) {
        V[i].addScaledVector(_u31.copy(targets[i]).sub(P[i]), K * h);
        V[i].y -= 1.6 * sc * h;
        V[i].multiplyScalar(Math.exp(-DAMP * h));
        P[i].addScaledVector(V[i], h);
        _u31.copy(P[i]).sub(P[i - 1]);
        const L = c.tailLen[i - 1] * sc, len = _u31.length() || 1e-6;
        P[i].copy(P[i - 1]).addScaledVector(_u31, L / len);
      }
    }
    for (let i = 0; i < n; i++) {
      const child = i + 1 < n ? tb[i + 1].getWorldPosition(_u2) : tb[i].localToWorld(_u32.copy(c.tailTip));
      aim(tb[i], child, P[i + 1]);
      if (i + 1 < n) P[i + 1].copy(tb[i + 1].getWorldPosition(_u2));
    }
  }

  update(dt) {
    if (!this.cats.length) return;
    dt = Math.min(dt, 0.08);
    const scare = this.walk?.active ? this.walk.pos : null;
    const cam = this.v.camera; cam.updateMatrixWorld();
    _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const fr = this.frustum.setFromProjectionMatrix(_m), sph = this.sph;
    // Whether any cat is worth asking for frames for. A cat round the back of the building changes nothing on
    // screen, and saying the scene is animating turns off the still-frame refinement for the whole picture
    // (see seen.js). Near ones count even when out of view: they can walk into it.
    let seen = false;
    for (const c of this.cats) {
      if (c.item.fall || !c.item.node.visible) continue;   // still dropping in, or being moved
      this.think(c, dt, scare); this.fidget(c, dt);
      this.locomote(c, dt); 
      // once it is back on its feet after a sit, a nap or a stretch, its paws start again from under it
      const posed = Math.max(c.sit, c.nap, c.stretch);
      if (posed > 0.5) c.wasPosed = true; else if (posed < 0.05 && c.wasPosed) { c.wasPosed = false; this.replant(c); }
      this.feet(c, dt); this.place(c);
      // the sun's shadow map is only redrawn while a cat is on the move or getting up or down, and then at a
      // capped rate: not for breathing or a turn of the head
      const settling = (c.sit > 0.01 && c.sit < 0.99) || (c.nap > 0.01 && c.nap < 0.99) || c.stretch > 0.01;
      sph.center.copy(c.pos); sph.radius = 0.6 * c.scale;
      const d2 = c.pos.distanceToSquared(cam.position);
      const near = d2 < 144, inView = fr.intersectsSphere(sph) && d2 < 3600;
      if (near || inView) seen = true;
      // Redrawing the shadows asks for a frame, which starts the still image over: only for a cat that shows.
      if (c.item.asset.shadow && (c.speed > 0.01 || settling) && (near || inView) && d2 < 900) this.v.shadowsDirty(true);
      if (!inView) continue;
      this.pose(c, dt); this.apply(c); this.tailStep(c, dt);
    }
    this.v.setAnimating('cats', seen);
  }
}

const _u1 = new THREE.Vector3(), _u2 = new THREE.Vector3(), _u3 = new THREE.Vector3(), _u4 = new THREE.Vector3();
const _u5 = new THREE.Vector3(), _u6 = new THREE.Vector3(), _u7 = new THREE.Vector3(), _u8 = new THREE.Vector3();
const _u9 = new THREE.Vector3(), _u10 = new THREE.Vector3(), _u11 = new THREE.Vector3(), _u12 = new THREE.Vector3();
const _u13 = new THREE.Vector3(), _u14 = new THREE.Vector3(), _u15 = new THREE.Vector3(), _u16 = new THREE.Vector3();
const _u17 = new THREE.Vector3(), _u18 = new THREE.Vector3(), _u19 = new THREE.Vector3(), _u20 = new THREE.Vector3();
const _u21 = new THREE.Vector3(), _u22 = new THREE.Vector3(), _u23 = new THREE.Vector3(), _u24 = new THREE.Vector3();
const _u25 = new THREE.Vector3(), _u26 = new THREE.Vector3(), _u27 = new THREE.Vector3(), _u28 = new THREE.Vector3();
const _u29 = new THREE.Vector3(), _u30 = new THREE.Vector3(), _u31 = new THREE.Vector3(), _u32 = new THREE.Vector3();
const _msc = new THREE.Vector3(), _rg = new THREE.Vector3();
// How each model was built, kept beside it rather than on it: three.js copies userData through JSON when an
// object is cloned, which bone references would not survive.
const BUILT = new WeakMap();
const _mq = new THREE.Quaternion(), _hq = new THREE.Quaternion(), _hq2 = new THREE.Quaternion();
const _hq3 = new THREE.Quaternion(), _hq4 = new THREE.Quaternion();
const _eu = new THREE.Euler();
