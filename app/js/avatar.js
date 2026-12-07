// Walk-mode avatars. Both face -Z at rotation 0, matching the walk controller's yaw convention, and share one
// procedural animation (Rig): walk, run, strafe, crouch, commando crawl, jump and landing, and holding the blaster
// in both hands with two-bone arm IK.
// - Person: a rigged character (models/avatar.glb, "Avatar 2" by archaosnihilist, CC BY 4.0). The animation drives
//   a set of invisible joints, and every frame those joint rotations are carried over to the character's own
//   skeleton (see Person.applyPose).
// - Robot: an original humanoid robot built from primitives, used while the person loads or when chosen.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { makeGun } from './combat.js';

const lerp = (a, b, t) => a + (b - a) * t;
const DOWN = new THREE.Vector3(0, -1, 0), UPV = new THREE.Vector3(0, 1, 0), ZERO = new THREE.Vector3();

// ---------- Motion capture ----------
// Animation clips from the Universal Animation Library (Quaternius, CC0), baked once into models/anims.json:
// per frame, the pelvis position (as a fraction of its standing height), the pelvis, chest, head and feet turned from
// their rest pose, and the direction of each thigh, shin, upper arm and forearm, all in the avatar's frame (facing
// -z). Directions rather than bone angles, so the same data drives any skeleton: the walk avatar, the robot and the
// walking people fitted from building models.
export const MOCAP = { data: null };
const LOCO = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop'];
const ANCHOR = [0, 1.5, 3.6, 6.8]; // m/s at which each of LOCO plays on its own (scaled by leg length)
(async () => {
  try { const r = await fetch('./models/anims.json'); if (r.ok) MOCAP.data = await r.json(); } catch (e) { /* procedural animation only */ }
})();
const N_F = 47; // floats per frame
// Pose of a clip at time t (seconds; loops if loop), linearly between frames, into out.
function sampleClip(clip, t, loop, out) {
  const fps = MOCAP.data.fps, n = clip.f.length;
  let x = t * fps;
  if (loop) { const L = n - 1; x = ((x % L) + L) % L; } else x = Math.min(Math.max(x, 0), n - 1);
  const i = Math.floor(x), k = x - i, a = clip.f[i], b = clip.f[Math.min(i + 1, n - 1)];
  for (let j = 0; j < N_F; j++) out[j] = a[j] + (b[j] - a[j]) * k;
  return out;
}
// acc += w · pose (quaternions kept in one hemisphere so they average sensibly).
function addPose(acc, pose, w) {
  for (let j = 0; j < 3; j++) acc[j] += pose[j] * w;
  for (let q = 3; q < 23; q += 4) {
    const dot = acc[q] * pose[q] + acc[q + 1] * pose[q + 1] + acc[q + 2] * pose[q + 2] + acc[q + 3] * pose[q + 3], s = dot < 0 ? -w : w;
    for (let j = 0; j < 4; j++) acc[q + j] += pose[q + j] * s;
  }
  for (let j = 23; j < N_F; j++) acc[j] += pose[j] * w;
}
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _va = new THREE.Vector3(), _vb = new THREE.Vector3();
const quatAt = (f, o, q) => q.set(f[o], f[o + 1], f[o + 2], f[o + 3]).normalize();
const dirAt = (f, o, v) => v.set(f[o], f[o + 1], f[o + 2]).normalize();

// Casual style. The library is cut for games: a ready stance with feet wide apart, arms held out from the body
// and the chest pitched forward (16–18° in its idle and walk). People strolling round a suburb stand taller and
// looser, so every captured pose is eased toward that before it is applied: the chest (and with it the head)
// comes up by RELAX.chest radians, and the legs and arms are swung in toward the body's midline, keeping the
// knee and elbow bends as captured.
const RELAX = { chest: 0.2, legs: 0.55, arms: 0.45 };
const _rx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), RELAX.chest);
function relax(f) {
  // Chest and head turned upright about the body's side-to-side axis (premultiplied: a turn in the body's frame).
  for (const o of [7, 11]) { _qa.set(f[o], f[o + 1], f[o + 2], f[o + 3]).premultiply(_rx); f[o] = _qa.x; f[o + 1] = _qa.y; f[o + 2] = _qa.z; f[o + 3] = _qa.w; }
  // A limb pair (upper, lower) swung about the forward axis by k of the upper part's sideways angle.
  const inward = (o, k) => {
    const a = Math.atan2(f[o], -f[o + 1]), t = -a * k, c = Math.cos(t), sn = Math.sin(t);
    for (const j of [o, o + 3]) { const x = f[j], y = f[j + 1]; f[j] = x * c - y * sn; f[j + 1] = x * sn + y * c; }
  };
  inward(23, RELAX.legs); inward(29, RELAX.legs); inward(35, RELAX.arms); inward(41, RELAX.arms);
  return f;
}

export const ROBOT_HEIGHT = 1.73; // metres, top of the head (both avatars)
// The wings' mesh and its flap come from this model. Its feather texture does not: that is still the map from
// the earlier 'Angel wings' upload (sxnneh, Sketchfab Standard), which the two share because they come from the
// same base art - same material name, same u range, v mirrored. CC BY 4.0 requires this credit to be shown;
// nothing displays WINGS_CREDIT yet.
export const WINGS_CREDIT = { title: 'Wings', author: 'reven4300', license: 'CC BY 4.0', url: 'https://sketchfab.com/3d-models/wings-a765935510eb447aa4cb1ffa0817be28', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
export const AVATAR_CREDIT = { title: 'Avatar 2', author: 'archaosnihilist', license: 'CC BY 4.0', url: 'https://sketchfab.com/3d-models/avatar-2-9ca9f0854ade456fad0b95f4104d9904', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };

// The figures you can walk as. Each is a rigged character that the shared animation drives, and each is fetched
// the first time it is chosen, so walk mode never waits for more than the one figure in use; the robot stands in
// meanwhile and is built in code, with no file to fetch. The same figures can be put in the scene as objects
// (Scene › Objects › People), where they can be shot at and given a quest.
export const AVATARS = [
  { id: 'person', name: 'Person', file: './models/avatar.glb', credit: AVATAR_CREDIT },
  { id: 'kara', name: 'Kara', file: './models/person_kara.glb', credit: { title: 'Kara — Detroit: Become Human' },
    restricted: 'A character owned by its publisher: check your rights before you publish' },
  { id: 'gavin', name: 'Gavin', file: './models/person_gavin.glb', credit: { title: 'Gavin Reed — Detroit: Become Human' },
    restricted: 'A character owned by its publisher: check your rights before you publish' },
  { id: 'scanned', name: 'Scanned Person', file: './models/person_scan.glb', credit: { title: 'Human 3D model scanned with iPhone X' } },
  { id: 'nathan', name: 'Nathan', file: './models/person_nathan.glb', credit: { title: 'Nathan — Renderpeople' },
    restricted: 'A stock figure licensed from its publisher: check your rights before you publish' },
  { id: 'robot', name: 'Robot' },
];
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
// Two-bone arm IK in torso space: shoulder S reaches hand target T, elbow bending toward the pole direction.
// qS turns a limb hanging straight down into the upper arm; qE does the same for the forearm, in the upper arm's frame.
function solveArm(S, T, pole, qS, qE, L1, L2) {
  const u = T.clone().sub(S); let d = u.length(); u.divideScalar(d || 1);
  d = THREE.MathUtils.clamp(d, 0.08, L1 + L2 - 1e-3);
  const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  _w.copy(pole).addScaledVector(u, -pole.dot(u)); if (_w.lengthSq() < 1e-8) _w.set(0, -1, 0); _w.normalize();
  const E = S.clone().addScaledVector(u, a).addScaledVector(_w, hh), H = S.clone().addScaledVector(u, d);
  qS.setFromUnitVectors(DOWN, _v.subVectors(E, S).normalize());
  qE.setFromUnitVectors(DOWN, H.sub(E).normalize().applyQuaternion(_q2.copy(qS).invert()));
}
export function blobShadow() {
  // Soft contact shadow under the feet (cheap; the sun shadow map is not redrawn every frame).
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.name = '__avatarShadow'; m.renderOrder = 1;
  return m;
}

// ---------- Wings ----------
// A pair of translucent, faintly iridescent wings (a larger forewing and a smaller hindwing on each side) that grow
// out of the upper back. Opening, flapping (a quick sweep back, then a strong stroke forward and down), a light
// flutter while gliding, and folding away after landing.
function wingTexture() {
  const W = 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const outline = () => {
    x.beginPath(); x.moveTo(6, H * 0.46);
    x.bezierCurveTo(W * 0.22, H * 0.06, W * 0.62, H * 0.02, W - 12, H * 0.3);
    x.bezierCurveTo(W + 4, H * 0.42, W - 8, H * 0.64, W - 40, H * 0.68);
    x.bezierCurveTo(W * 0.62, H * 0.98, W * 0.24, H * 0.92, 6, H * 0.6);
    x.closePath();
  };
  x.save(); outline(); x.clip();
  let g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(225,246,255,0.62)'); g.addColorStop(0.55, 'rgba(205,236,255,0.34)'); g.addColorStop(1, 'rgba(235,225,255,0.22)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // A soft rainbow sheen across the membrane.
  g = x.createLinearGradient(0, H, W, 0);
  g.addColorStop(0, 'rgba(120,220,255,0.10)'); g.addColorStop(0.4, 'rgba(180,140,255,0.10)'); g.addColorStop(0.7, 'rgba(120,255,220,0.08)'); g.addColorStop(1, 'rgba(255,200,240,0.10)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // Veins fanning out from the root, with a few cross veins between them.
  x.strokeStyle = 'rgba(255,255,255,0.7)'; x.lineCap = 'round';
  const veins = [];
  for (let i = 0; i < 7; i++) {
    const t = i / 6, ex = W * (0.55 + 0.45 * Math.sin(t * Math.PI * 0.95)), ey = H * (0.12 + 0.78 * t);
    const pts = [[6, H * 0.52]];
    for (let k = 1; k <= 12; k++) { const u = k / 12; pts.push([6 + (ex - 6) * u, H * 0.52 + (ey - H * 0.52) * Math.pow(u, 0.8) + Math.sin(u * 6 + i) * 3]); }
    veins.push(pts);
    x.lineWidth = 2.6 - 1.4 * Math.abs(t - 0.3); x.beginPath(); pts.forEach(([px, py], k) => (k ? x.lineTo(px, py) : x.moveTo(px, py))); x.stroke();
  }
  x.lineWidth = 0.9; x.strokeStyle = 'rgba(255,255,255,0.4)';
  for (let i = 0; i < veins.length - 1; i++) for (let k = 3; k < 12; k += 2) { const a = veins[i][k], b = veins[i + 1][k + (k % 3 === 0 ? 1 : 0)]; x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); }
  x.restore();
  // Bright rim with a pale-blue glow.
  x.save(); x.shadowColor = 'rgba(94,200,255,0.9)'; x.shadowBlur = 10; x.lineWidth = 3; x.strokeStyle = 'rgba(240,252,255,0.95)'; outline(); x.stroke(); x.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
class Wings {
  constructor(scale = 1) {
    const tex = wingTexture();
    this.mat = new THREE.MeshPhysicalMaterial({ name: 'Wings', map: tex, emissiveMap: tex, emissive: new THREE.Color('#9fdcff'), emissiveIntensity: 0.35, transparent: true, opacity: 0, alphaTest: 0.03,
      side: THREE.DoubleSide, depthWrite: false, roughness: 0.18, metalness: 0, iridescence: 0.9, iridescenceIOR: 1.35, iridescenceThicknessRange: [180, 620] });
    this.mat.userData.noEdit = true;
    const panel = (len, chord) => new THREE.PlaneGeometry(len, chord, 12, 3).translate(len / 2, 0, 0);
    const fore = panel(0.98 * scale, 0.42 * scale), hind = panel(0.7 * scale, 0.33 * scale);
    this.group = new THREE.Group(); this.group.name = '__wings'; this.group.visible = false;
    this.pivots = [1, -1].map((sx) => {
      const side = new THREE.Group(); side.scale.x = sx; this.group.add(side); // the left side is the right one mirrored
      const pivot = new THREE.Group(); side.add(pivot);
      const f = new THREE.Mesh(fore, this.mat); f.rotation.z = 0.42; f.position.set(0.03, 0.04, 0);
      const h = new THREE.Mesh(hind, this.mat); h.rotation.z = -0.38; h.position.set(0.03, -0.06, 0.01);
      for (const m of [f, h]) { m.castShadow = true; m.receiveShadow = false; m.renderOrder = 6; m.userData.noAO = true; }
      pivot.add(f, h);
      return pivot;
    });
    this.k = 0; this.t = 0; this.flapP = 1;
  }
  flap() { this.flapP = 0; }
  // open: wings out (flying or just landed). Returns true while they move.
  // dive: folded down along the body (still showing) for a fast descent.
  update(dt, open, dive = false) {
    const k0 = this.k;
    const d0 = this.d || 0; this.d = d0 + ((dive && open ? 1 : 0) - d0) * Math.min(1, dt * 8);
    this.k += ((open ? 1 : 0) - this.k) * Math.min(1, dt * (open ? 7 : 2.5));
    if (this.k < 0.004 && !open) { this.k = 0; this.group.visible = false; return k0 > 0; }
    this.group.visible = true; this.t += dt;
    const e = this.k * this.k * (3 - 2 * this.k);
    this.group.scale.setScalar(0.12 + 0.88 * e);
    this.mat.opacity = 0.92 * e;
    let stroke = 0;
    if (this.flapP < 1) { this.flapP = Math.min(1, this.flapP + dt / 0.34); const p = this.flapP; stroke = Math.sin(2 * Math.PI * p) * (p < 0.5 ? 0.55 : 1.0); }
    // Folded: swept right back along the spine. Open: spread, slightly back, with a fine flutter.
    const sweep = 1.3 + (-0.12 - 1.3) * e + stroke + 0.05 * Math.sin(this.t * 11) * e;
    const d = this.d * this.d * (3 - 2 * this.d);
    for (const p of this.pivots) { p.rotation.y = sweep + (0.55 - sweep) * d; p.rotation.x = 0.08 * e * (1 - d); p.rotation.z = -1.25 * d + 0.03 * Math.sin(this.t * 23) * d; }
    return true;
  }
}

// Feathered angel wings ("Angel wings" by sxnneh, Sketchfab; models/angel_wings.glb, prepared by
// tools/wings.mjs): a left and a right wing, each turned at its root on the upper back. Folded they lie swept back
// and down along the spine; opening they spread wide with the feathers trailing back; a flap is a lift and a strong
// downstroke; gliding they hold out with a slow soaring sway; diving they are half folded back.
let angelGLB = null;
export function loadAngelWings(url = './models/angel_wings.glb') {
  return (angelGLB ||= (async () => {
    let buf = null;
    try { const r = await fetch(url); if (r.ok) buf = await r.arrayBuffer(); } catch (e) { /* try the text copy */ }
    if (!buf || new Uint32Array(buf.slice(0, 4))[0] !== 0x46546c67) { // 'glTF'; hosts that do not serve .glb get base64 text
      const r = await fetch(url + '.txt'); if (!r.ok) throw new Error('Wings file not found');
      const bin = atob((await r.text()).trim()), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      buf = u8.buffer;
    }
    return new GLTFLoader().parseAsync(buf, '');
  })());
}
export class AngelWings {
  constructor(gltf, scale = 1) {
    this.group = new THREE.Group(); this.group.name = '__wings'; this.group.visible = false;
    this.pivots = [];
    // Cloned through SkeletonUtils: copying the geometry into a fresh Mesh drops the skeleton, and the wings
    // would then hold their bind pose however the bones are driven.
    const rigged = cloneSkinned(gltf.scene);
    for (const [name, s] of [['Wing_R', 1], ['Wing_L', -1]]) {
      const src = rigged.getObjectByName(name); if (!src) continue;
      const pivot = new THREE.Group(); pivot.position.copy(src.position).multiplyScalar(scale); pivot.rotation.order = 'YZX'; pivot.userData.side = s;
      src.position.set(0, 0, 0); src.scale.setScalar(scale);
      src.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true; o.userData.noAO = true; o.frustumCulled = false;
        for (const m of [].concat(o.material)) {
          m.userData.noEdit = true;
          m.side = THREE.DoubleSide;
          // The feather map's alpha is only the silhouette. Blend it and the wing looks like glass.
          m.transparent = false; m.opacity = 1; m.depthWrite = true; m.blending = THREE.NormalBlending;
          m.alphaTest = Math.max(m.alphaTest || 0, 0.5);
          if (m.map) { m.map.premultiplyAlpha = false; m.map.needsUpdate = true; }
          m.needsUpdate = true;
        }
      });
      pivot.add(src);
      this.group.add(pivot); this.pivots.push(pivot);
    }
    // The stroke is the wing model's own authored flap, resampled onto a chain per side. The same motion
    // serves the glide, run slowly and shallowly.
    this.mixer = new THREE.AnimationMixer(this.group);
    const clip = (gltf.animations || []).find((c) => c.name === 'Flap_Loop');
    this.cycle = clip ? clip.duration : 0;   // the clip is one full stroke
    this.action = clip ? this.mixer.clipAction(clip) : null;
    if (this.action) { this.action.play(); this.action.weight = 0; }
    this.phase = 0; this.w = 0;
    this.k = 0; this.t = 0; this.flapP = 1; this.flapT = 0.45; this.d = 0;
  }
  // Holding F flaps every FLAP_EVERY s: a repeat flap fits that beat exactly, so a new one never cuts the
  // last short. Keep the first number in step with FLAP_EVERY in tour.js if either is retimed.
  flap() { this.flapT = this.flapP < 1 ? 0.44 : 0.6; this.flapP = 0; }
  update(dt, open, dive = false) {
    const k0 = this.k;
    this.d += ((dive && open ? 1 : 0) - this.d) * Math.min(1, dt * 6);
    // Opening took about a fifth of a second, which read as the wings appearing rather than unfurling.
    this.k += ((open ? 1 : 0) - this.k) * Math.min(1, dt * (open ? 2.6 : 2.2));
    // Drop them once the fold has shrunk them past seeing: the tail of the ease would otherwise keep a
    // hundredth-scale pair of wings in the scene for about another second.
    if (this.k < 0.02 && !open) { this.k = 0; this.group.visible = false; return k0 > 0; }
    this.group.visible = true; this.t += dt;
    const e = this.k * this.k * (3 - 2 * this.k), fold = 1 - e;
    // Opening and folding run as two stages rather than one blend, so the wings read as unfurling rather than
    // inflating: swept back and tucked first, then grown out to the sides. Folding is the same in reverse -
    // sweep back, tuck, then shrink away to nothing. The old single ramp bottomed out at 0.3 and the wings
    // were then switched off at that size, which is what made them vanish with a pop.
    const back = THREE.MathUtils.smoothstep(fold, 0, 0.6);   // swept back and tucked
    const gone = THREE.MathUtils.smoothstep(fold, 0.4, 1);   // then minimised away
    this.group.scale.setScalar(Math.max(0.015, 1 - gone));
    // The beat a flap runs on; the shape of the stroke itself now comes from the captured clip below.
    const wasFlapping = this.flapP < 1;
    if (wasFlapping) this.flapP = Math.min(1, this.flapP + dt / this.flapT);
    const d = this.d * this.d * (3 - 2 * this.d);
    // Run the captured stroke: at flap speed while flapping, slow and shallow while gliding.
    if (this.action && this.cycle > 0) {
      const flapping = wasFlapping;
      const rate = flapping ? this.cycle / Math.max(0.05, this.flapT) : 0.12;
      // Hold the authored stroke at full weight the whole time the wings exist, and change only how fast it
      // runs. Fading the weight blends back toward the model's bind pose, and this rig's bind pose is a folded
      // one sitting low and turned inward: fading it dropped the wings to hip height on a glide, and on a fold
      // carried each wing across the centreline to where the other one should be.
      const want = 1;
      this.w += (want - this.w) * Math.min(1, dt * 8);
      this.phase += dt * rate;
      this.action.weight = this.w;
      this.mixer.setTime(this.phase % this.cycle);
    }
    for (const p of this.pivots) {
      const s = p.userData.side;
      // Open, each wing is turned about its own length so its feathers trail back from the shoulders like a
      // glider's (they are modelled upright, as an angel stands); folded, they hang upright again.
      // The wings arrive already seated on the back - placed against the figure in Blender and baked into the
      // model - so open is the pose as authored and nothing is added to it. These carry only the departures:
      // folding away behind the shoulders, and the sweep taken up in a dive. The old 1.05 rad of trail existed
      // to lay a flat procedural fan down onto the back, and applied here it tilts the placement twice.
      // Swept back about the shoulder, not folded across it: at -1.35 rad each wing swung past the centre line
      // and ended up on the other side of the figure. This keeps every wing on its own side throughout.
      let sweep = -0.85 * back, lift = -0.18 * back, trail = 0.25 * back;
      sweep += (-0.95 - sweep) * d; lift += (-0.3 - lift) * d; trail += (0.45 - trail) * d;
      p.rotation.set(trail, s * sweep, s * lift);
    }
    return true;
  }
}

// A handheld laser distance meter, held where the blaster would be (both hands on it): a yellow body with black
// rubber ends, a small screen on top and the red lens at the front (its long axis along -Z, like the blaster).
function makeLaserMeter() {
  const g = new THREE.Group(); g.name = '__laser';
  const mat = (c, r = 0.55, e = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0, emissive: e ? c : 0x000000, emissiveIntensity: e });
  const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  const yellow = mat(0xf2b705, 0.45), black = mat(0x1d1f22, 0.8), screen = mat(0x9fc7b8, 0.25, 0.25), lens = mat(0xff2a1a, 0.2, 1.6);
  box(0.058, 0.04, 0.2, yellow, 0, -0.03, -0.16);          // body
  box(0.062, 0.044, 0.025, black, 0, -0.03, -0.27);        // front bumper
  box(0.062, 0.044, 0.02, black, 0, -0.03, -0.055);        // back bumper
  box(0.04, 0.004, 0.06, screen, 0, -0.0085, -0.18);       // screen
  box(0.03, 0.004, 0.02, black, 0, -0.0085, -0.125);       // button
  box(0.014, 0.014, 0.004, lens, 0.012, -0.03, -0.2845);    // lens
  const emitter = new THREE.Object3D(); emitter.position.set(0.012, -0.03, -0.29); g.add(emitter);
  return { group: g, emitter };
}

// ---------- Shared animation ----------
// Subclasses build: group, hips, torso, head, arms [{ sh, el, sx }], legs [{ hip, knee, ankle, sx }], blob, and set
// K (body measurements, in the avatar's own units before scaling) and size (scale to ROBOT_HEIGHT).
export class Rig {
  // gear: false for figures in the model, which carry no blaster and have no wings.
  initRig(gear = true) {
    this.gear = gear;
    if (gear) {
      this.gunKit = makeGun();
      this.gunPivot = new THREE.Group(); this.gunPivot.position.copy(this.K.pivot); this.torso.add(this.gunPivot);
      this.gunPivot.add(this.gunKit.group); this.gunKit.group.visible = false;
      this.laserKit = makeLaserMeter(); this.gunPivot.add(this.laserKit.group); this.laserKit.group.visible = false;
    }
    this.aimK = 0; this.recoil = 0; this.aimPoint = null; this.ikS = [new THREE.Quaternion(), new THREE.Quaternion()]; this.ikE = [new THREE.Quaternion(), new THREE.Quaternion()];
    this.phase = 0; this.land = 0;
    this.pose = { hip: [0, 0], hipZ: [0, 0], knee: [0, 0], ankle: [0, 0], arm: [0, 0], elbow: [0, 0], bob: 0, lean: 0, twist: 0, headTilt: 0, out: 0 };
    if (!gear) return;
    this.wingSets = { fairy: new Wings(this.K.wingScale || 1) };
    this.wings = this.wingSets.fairy;
    this.wings.group.position.copy(this.K.wingMount); this.torso.add(this.wings.group);
    this.gunKit.group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  }
  setVisible(v) { this.group.visible = v; this.blob.visible = v; }
  flap() { this.wings?.flap(); }
  // Which wings to fly with: 'fairy' (the see-through pair) or 'angel' (feathered; loaded the first time).
  async setWings(kind) {
    if (!this.wingSets) return;
    if (kind === 'angel' && !this.wingSets.angel) {
      const W = new AngelWings(await loadAngelWings(), (this.K.wingScale || 1) / (this.size || 1) * (this.K.angelScale || 1));
      W.group.position.copy(this.K.wingMount); this.torso.add(W.group);
      W.pivots.forEach((p) => p.traverse((o) => { if (o.isMesh) o.castShadow = this.castShadow !== false; }));
      this.wingSets.angel = W;
    }
    const next = this.wingSets[kind] || this.wingSets.fairy;
    if (next === this.wings) return;
    // Carry over how far open they are, so a switch in the air does not fold and reopen them.
    next.k = this.wings.k; next.t = this.wings.t; this.wings.group.visible = false; this.wings.k = 0;
    this.wings = next;
  }
  // Real sun shadows from the avatar (the shadow map is redrawn every frame while it moves).
  setCastShadow(on) { this.group.traverse((o) => { if (o.isMesh && !o.name.startsWith('__')) o.castShadow = on; }); for (const p of this.wings?.pivots || []) p.traverse((o) => { if (o.isMesh) o.castShadow = on; }); this.castShadow = on; }
  muzzleWorld(target = new THREE.Vector3()) { return this.gunKit.muzzle.getWorldPosition(target); }
  // Where the laser measurer's beam leaves it (when it is in hand).
  laserWorld(target = new THREE.Vector3()) { return this.laserKit?.group.visible ? this.laserKit.emitter.getWorldPosition(target) : null; }

  // fwd / side: velocity in the avatar's own frame (m/s). crouch, prone (lying down and crawling) and ads 0..1.
  // Returns true while still animating.
  // fly: wings out. While flying the body leans into the glide, legs trail and arms open a little.
  update(dt, { fwd = 0, side = 0, airborne = false, vy = 0, crouch = 0, prone = 0, ads = 0, floorY = 0, feetY = 0, armed = false, fly = false, dive = false, look = null, sit = 0 }) {
    const K = this.K;
    const speed = Math.hypot(fwd, side) / this.size; // in the avatar's own (unscaled) units, so the feet stay planted
    const run = THREE.MathUtils.clamp((speed - 3.0) / 2.4, 0, 1);
    const a = THREE.MathUtils.clamp(speed / 1.6, 0, 1);
    const fb = speed > 0.05 ? fwd / speed : 0, sl = speed > 0.05 ? side / speed : 0;
    if (!airborne) this.phase += dt * speed * (4.4 - run * 1.6) / K.legScale;
    this.land = Math.max(0, this.land - dt * 3.5);
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    const T = { hip: [0, 0], hipZ: [0, 0], knee: [0, 0], ankle: [0, 0], arm: [0, 0], elbow: [0, 0], bob: 0, lean: 0, twist: 0, headTilt: 0, out: 0 };
    if (sit) {
      // Seated: thighs level, shins down, feet flat; sitting back a little, forearms resting on the thighs.
      T.hip = [1.5, 1.45]; T.knee = [-1.45, -1.5]; T.arm = [0.45, 0.4]; T.elbow = [0.95, 0.9];
      T.lean = -0.08; T.headTilt = 0.04; T.bob = 0; T.out = 0.05;
    } else if (airborne && fly) {
      const glide = THREE.MathUtils.clamp(Math.max(0, fwd) / (5 * this.size), 0, 1);
      T.hip = [-0.1 - 0.12 * glide, 0.08]; T.knee = [-0.3, -0.62]; T.arm = [0.2 + 0.25 * glide, 0.2 + 0.25 * glide]; T.elbow = [0.3, 0.3];
      // Flying forward the body tips gently into the flight (about 25° from the hips at full speed, a little more
      // through the back); flying backwards it leans back a little (about 10°).
      const backK = THREE.MathUtils.clamp(-fwd / (3 * this.size), 0, 1);
      T.lean = 0.1 + 0.15 * glide - 0.1 * backK; T.headTilt = -0.12 - 0.2 * glide + 0.08 * backK; T.bob = 0; T.out = 0.45;
      this.flyWant = 0.12 + 0.32 * glide - 0.3 * backK; // the whole body's pitch (below); negative leans back
      if (dive) { T.hip = [0.05, 0.05]; T.knee = [-0.15, -0.2]; T.arm = [0.1, 0.1]; T.elbow = [0.2, 0.2]; T.lean = 0.35; T.headTilt = -0.35; T.out = 0.05; } // tucked
    } else if (airborne) {
      // A natural jump: both legs curled forward, thighs raised and knees bent, the left a little ahead of the
      // right. The arms swing against the legs, both curled at the elbow: the right forward (hand at chest height),
      // the left a little back. Rising they tuck up more; falling they open a little, ready to land.
      const rise = THREE.MathUtils.clamp(vy / 2.5, 0, 1), fall = THREE.MathUtils.clamp(-vy / 3, 0, 1);
      const thigh = 0.85 + 0.3 * rise - 0.3 * fall, bend = 1.35 + 0.3 * rise - 0.4 * fall;
      T.hip = [thigh + 0.1, thigh - 0.08];
      T.knee = [-(bend + 0.05), -(bend - 0.1)];
      T.arm = [-0.28 - 0.1 * rise + 0.12 * fall, 0.95 + 0.1 * rise - 0.2 * fall]; T.elbow = [0.95, 1.4]; T.out = 0.12;
      T.lean = 0.12 - 0.06 * fall; T.bob = -0.02; T.headTilt = -0.06 + 0.12 * fall;
    } else if (this.basic) {
      // Figures from the model: a plain, gentle walk. Their skeletons are fitted from the shape, so big arm and
      // torso moves bend the mesh badly; the legs stride, the arms swing a little and the body stays upright.
      const amp = 0.38 + run * 0.2;
      T.hip = [s * amp * a, -s * amp * a];
      T.knee = [-(0.05 + Math.max(0, c) * 0.55) * a, -(0.05 + Math.max(0, -c) * 0.55) * a];
      T.arm = [-s * 0.16 * a, s * 0.16 * a];
      T.elbow = [0.08 * a, 0.08 * a];
      T.bob = -Math.abs(c) * 0.015 * a;
    } else {
      const amp = 0.5 + run * 0.35;
      // Forward/back steps swing the legs fore-aft; strafing swings them sideways (CS-style sidestep).
      T.hip = [s * amp * a * fb, -s * amp * a * fb];
      T.hipZ = [s * 0.32 * a * sl, -s * 0.32 * a * sl];
      T.knee = [-(0.08 + Math.max(0, c) * (0.75 + run * 0.6)) * a, -(0.08 + Math.max(0, -c) * (0.75 + run * 0.6)) * a];
      T.arm = [-s * (0.4 + run * 0.5) * a * fb * K.armSwing, s * (0.4 + run * 0.5) * a * fb * K.armSwing];
      T.elbow = [(0.25 + run * 0.9) * a + 0.12, (0.25 + run * 0.9) * a + 0.12];
      T.bob = -Math.abs(c) * (0.025 + run * 0.035) * a;
      T.lean = (0.04 + run * 0.12) * a * fb; T.twist = s * 0.07 * a * Math.abs(fb);
      if (this.land > 0) { const l = this.land * this.land; T.bob -= 0.12 * l; T.knee = T.knee.map((k) => k - 0.9 * l); T.hip = T.hip.map((h) => h + 0.45 * l); T.lean += 0.15 * l; }
    }
    if (crouch > 0) {
      T.bob -= 0.32 * crouch; T.hip = T.hip.map((h) => h + 1.0 * crouch); T.knee = T.knee.map((k) => k - 1.75 * crouch);
      T.lean += 0.28 * crouch; T.elbow = T.elbow.map((e) => e + 0.5 * crouch); T.arm = T.arm.map((x) => x + 0.35 * crouch);
    }
    if (prone > 0.001) {
      this.crawl = (this.crawl || 0) + dt * speed * 6;
      const cs = Math.sin(this.crawl), ca = THREE.MathUtils.clamp(speed / 0.45, 0, 1), up0 = Math.max(0, cs) * ca, up1 = Math.max(0, -cs) * ca;
      // Alternate knee drawn up and out on each side, elbows reaching forward in turn.
      const R = { hip: [0.08 + 0.3 * up0, 0.08 + 0.3 * up1], hipZ: [-(0.2 + 0.3 * up0), 0.2 + 0.3 * up1], knee: [-(0.25 + 0.9 * up0), -(0.25 + 0.9 * up1)],
        arm: [1.8 + 0.45 * cs * ca, 1.8 - 0.45 * cs * ca], elbow: [1.1 - 0.35 * cs * ca, 1.1 + 0.35 * cs * ca], bob: 0, lean: -0.1, twist: 0.06 * cs * ca, headTilt: 1.15 };
      for (const key in R) T[key] = Array.isArray(R[key]) ? T[key].map((x, i) => lerp(x, R[key][i], prone)) : lerp(T[key], R[key], prone);
    }
    T.ankle = [-(T.hip[0] + T.knee[0]) * (airborne ? 0.4 : 1), -(T.hip[1] + T.knee[1]) * (airborne ? 0.4 : 1)];
    if (sit) this.phase = 0;
    const k = 1 - Math.exp(-dt * (airborne ? 10 : 16));
    let change = 0;
    const P = this.pose;
    for (const key of ['hip', 'hipZ', 'knee', 'ankle', 'arm', 'elbow']) for (let i = 0; i < 2; i++) { const d = T[key][i] - P[key][i]; P[key][i] += d * k; change += Math.abs(d); }
    for (const key of ['bob', 'lean', 'twist', 'headTilt', 'out']) { const d = T[key] - P[key]; P[key] += d * k; change += Math.abs(d); }
    const want = armed ? 1 : 0, ak0 = this.aimK;
    const ak = (this.aimK += (want - this.aimK) * Math.min(1, dt * 9));
    this.recoil *= Math.exp(-dt * 16);
    const twist = P.twist * (1 - 0.8 * ak), lean = P.lean * (1 - 0.5 * ak);
    // Whole rotations, not just the bend: a captured move (walking, landing) leaves twists in these joints that
    // would otherwise stay on when the pose is set by hand (in the air, seated), turning the feet in or out.
    this.legs.forEach((L, i) => { L.hip.rotation.set(P.hip[i], 0, P.hipZ[i]); L.knee.rotation.set(P.knee[i], 0, 0); L.ankle.rotation.set(P.ankle[i], 0, 0); });
    this.arms.forEach((A, i) => { A.sh.rotation.set(P.arm[i], 0, A.sx * (K.armOut + P.out)); A.el.rotation.set(P.elbow[i], 0, 0); });
    // Lying down pitches the whole body forward about the hips, lowered to the floor and shifted back so the
    // body stays centred on the walker.
    this.hips.position.set(K.hip0.x, lerp(K.hip0.y + P.bob * K.legScale, K.proneY, prone), K.hip0.z + K.proneZ * prone);
    // Flying forward: the whole body pitches over from the hips, legs trailing behind.
    const fw = airborne && fly && !dive ? (this.flyWant || 0) : 0; this.flyWant = 0;
    const fp0 = this.flyPitch || 0, fp = (this.flyPitch = fp0 + (fw - fp0) * Math.min(1, dt * 4));
    this.hips.rotation.set(-Math.PI / 2 * prone - fp, -twist * 0.5, 0);
    this.torso.rotation.set(-lean, twist, 0);
    this.head.rotation.set(P.headTilt - lean * 0.6, 0, 0);
    // Flying: the head undoes the body's forward lean and faces where the camera looks (look = view pitch, up +).
    const hk0 = this.flyHeadK || 0, hk = (this.flyHeadK = hk0 + ((fly && airborne && look !== null ? 1 : 0) - hk0) * Math.min(1, dt * 6));
    if (hk > 0.001) this.head.rotation.x = lerp(this.head.rotation.x, THREE.MathUtils.clamp(lean + (this.flyPitch || 0) + (look ?? 0), -0.5, 1.7), hk);
    if (MOCAP.data && !this.basic) this.mocapPose(dt, { speed: Math.hypot(fwd, side), fb, sl, airborne: airborne || !!sit, vy, crouch, prone, fly });
    if (this.gunKit) { this.gunKit.group.visible = ak > 0.02 && !this.tool; this.laserKit.group.visible = ak > 0.02 && this.tool === 'laser'; }
    if (ak > 0.001 && this.gunKit) {
      // Point the gun at the aim point (no roll), add the recoil kick, then put both hands on it.
      this.group.updateMatrixWorld(true);
      const G = this.gunPivot;
      let pitch = 0;
      const pivot = K.pivot.clone().lerp(K.pivotAds, ads * (1 - prone)).lerp(K.pivotProne, prone);
      if (this.aimPoint) {
        const pw = this.torso.localToWorld(pivot.clone());
        const dir = this.aimPoint.clone().sub(pw);
        if (dir.lengthSq() > 0.36) {
          const inv = this.torso.getWorldQuaternion(_q).invert();
          dir.applyQuaternion(inv).normalize();
          const upL = UPV.clone().applyQuaternion(inv); // keep the gun upright in the world, also when lying down
          _q.setFromRotationMatrix(_m4.lookAt(ZERO, dir, upL));
          pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
        } else _q.identity();
      } else _q.identity();
      G.quaternion.copy(_q).multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), 0.12 * this.recoil));
      G.position.copy(pivot).add(_v.set(0, 0.008, 0.04).multiplyScalar(this.recoil).applyQuaternion(G.quaternion));
      this.head.rotation.x = lerp(this.head.rotation.x, pitch * (0.7 + 0.25 * ads), ak);
      this.head.rotation.z = -0.18 * ads * ak * (1 - prone); // cheek down onto the stock
      const Kit = this.gunKit, hands = [Kit.grip, Kit.fore];
      this.arms.forEach((A, i) => {
        const target = this.handPoint ? this.handPoint(A, G) : hands[A.sx > 0 ? 0 : 1].clone().applyQuaternion(G.quaternion).add(G.position);
        // Standing: right elbow flared out, left tucked under. Lying down: both elbows out and on the floor.
        const pole = (A.sx > 0 ? _w.set(1, -0.65, 0.55) : _w.set(-0.8, -1, 0.2)).lerp(_v.set(A.sx, -0.2, -1), prone);
        solveArm(A.sh.position, target, pole.clone(), this.ikS[i], this.ikE[i], K.L1, K.L2);
        A.sh.quaternion.slerp(this.ikS[i], ak);
        A.el.quaternion.slerp(this.ikE[i], ak);
      });
    }
    this.applyPose?.(ak, ads, prone);
    const h = Math.max(0, feetY - floorY);
    const yaw = this.group.rotation.y, back = 0.3 * prone * this.size;
    this.blob.position.set(this.group.position.x + Math.sin(yaw) * back, floorY + 0.012, this.group.position.z + Math.cos(yaw) * back);
    this.blob.rotation.y = yaw;
    const sc = Math.max(0.4, 1 - h * 0.45) * this.size * this.K.blob; this.blob.scale.set(sc, 1, sc * (1 + 1.1 * prone));
    this.blob.material.opacity = Math.max(0.15, 1 - h * 0.6) * (this.castShadow ? 0.55 : 1); // a contact shadow under the real one
    const wingsMoving = this.wings ? this.wings.update(dt, fly, dive) : false;
    const pc = Math.abs(prone - (this.lastProne ?? prone)); this.lastProne = prone;
    const breathing = !!MOCAP.data && !this.basic && (this.mo?.w || 0) > 0.01; // captured idles keep moving (breathing, shifting weight)
    return change > 0.002 || speed > 0.05 || airborne || this.land > 0 || this.recoil > 0.002 || Math.abs(ak - ak0) > 1e-4 || pc > 1e-4 || wingsMoving || breathing || !!this.once || Math.abs(this.flyPitch || 0) > 0.002;
  }
  // Plays the captured clips over the procedural pose: idle, walk, jog and sprint blended by speed (one shared
  // phase, so the feet keep their rhythm across the blend and the stride matches the ground covered), crouching
  // idle and walk, the jump loop in the air and the landing after a drop. Sidestepping, crawling and flying keep
  // the procedural animation, which this fades into.
  mocapPose(dt, { speed, fb, sl, airborne, vy, crouch, prone, fly }) {
    const D = MOCAP.data, C = D.clips, M = (this.mo ||= { phase: 0, idleT: Math.random() * 3, airT: 0, w: 0, acc: new Float32Array(N_F), tmp: new Float32Array(N_F), tmp2: new Float32Array(N_F) });
    // Leg length in metres: the clips' strides scale with it.
    const L0 = this.legs[0], legM = (L0.knee.position.length() + L0.ankle.position.length()) * this.size, sc = legM / D.leg;
    const moving = speed > 0.05;
    // Crawling has its own captured cycle; without it (an older anims.json) prone falls back to the hand-written pose.
    let want = C.Crawl_Fwd_Loop ? 1 : 1 - prone;
    if (airborne) want = 0; // jumping and flying are posed by hand (the captured jump held the arms awkwardly)
    if (moving && !airborne) want *= 1 - THREE.MathUtils.smoothstep(Math.abs(sl), 0.45, 0.85); // sidesteps stay procedural
    M.w += (want - M.w) * Math.min(1, dt * 8);
    if (M.w < 0.01) return;
    const acc = M.acc.fill(0), tmp = M.tmp, dir = fb < -0.2 ? -1 : 1;
    M.idleT += dt;
    // Standing locomotion: weights between neighbouring anchors.
    const stand = (out) => {
      out.fill(0);
      const v = speed / sc, A = ANCHOR;
      let i = 0; while (i < A.length - 2 && v > A[i + 1]) i++;
      const u = THREE.MathUtils.clamp((v - A[i]) / (A[i + 1] - A[i]), 0, 1);
      const name = (k) => (k === 0 ? this.idleClip || LOCO[0] : LOCO[k]); // people in a model may idle by chatting
      const pair = [[name(i), 1 - u], [name(i + 1), u]];
      // One phase for all: it advances by distance over the blended stride (metres per cycle).
      let stride = 0, sw = 0;
      for (const [n, w] of pair) if (C[n].speed > 0.05) { stride += C[n].speed * C[n].d * sc * w; sw += w; }
      if (sw > 0) M.phase += dir * dt * speed / (stride / sw);
      for (const [n, w] of pair) {
        if (w < 1e-3) continue;
        const clip = C[n], t = clip.speed > 0.05 ? M.phase * clip.d : M.idleT;
        addPose(out, sampleClip(clip, t, true, tmp), w);
      }
    };
    const crouched = (out) => {
      out.fill(0);
      const cf = C.Crouch_Fwd_Loop, u = THREE.MathUtils.clamp(speed / (cf.speed * sc * 1.6), 0, 1);
      M.cphase = (M.cphase || 0) + dir * dt * speed / (cf.speed * cf.d * sc);
      if (u > 1e-3) addPose(out, sampleClip(cf, M.cphase * cf.d, true, tmp), u);
      if (u < 0.999) addPose(out, sampleClip(C.Crouch_Idle_Loop, M.idleT, true, tmp), 1 - u);
    };
    // Crawling: the one cycle carries both, the clip running while moving and held still when not.
    const proned = (out) => {
      out.fill(0);
      const cw = C.Crawl_Fwd_Loop, u = THREE.MathUtils.clamp(speed / (cw.speed * sc * 1.2), 0, 1);
      M.pphase = (M.pphase || 0) + dir * dt * speed / (cw.speed * cw.d * sc);
      if (u > 1e-3) addPose(out, sampleClip(cw, M.pphase * cw.d, true, tmp), u);
      if (u < 0.999) addPose(out, sampleClip(cw, 0.25 * cw.d, true, tmp), 1 - u);
    };
    if (airborne && !fly) {
      M.airT += dt;
      sampleClip(C.Jump_Loop, M.airT, true, acc);
    } else {
      M.airT = 0;
      if (crouch < 0.999) stand(acc);
      if (crouch > 0.001) { crouched(M.tmp2); const a2 = M.tmp2; for (let j = 0; j < N_F; j++) acc[j] = acc[j] * (1 - crouch) + a2[j] * crouch; if (crouch >= 0.999) for (let j = 0; j < N_F; j++) acc[j] = a2[j]; }
      if (prone > 0.001 && C.Crawl_Fwd_Loop) { proned(M.tmp2); const a3 = M.tmp2; for (let j = 0; j < N_F; j++) acc[j] = acc[j] * (1 - prone) + a3[j] * prone; if (prone >= 0.999) for (let j = 0; j < N_F; j++) acc[j] = a3[j]; }
      // Landing from a drop: the start of the landing clip, by how hard it was.
      if (this.land > 0) { const l = this.land, land = sampleClip(C.Jump_Land, (1 - l) * 0.55, false, M.tmp2); for (let j = 0; j < N_F; j++) acc[j] += (land[j] - acc[j]) * l; }
    }
    // A one-off move on top (a flinch when hit), faded in and out over a few frames.
    const O = this.once;
    if (O && C[O.clip]) {
      O.t += dt;
      const d = C[O.clip].d * (O.span || 1), k = Math.min(1, O.t / 0.06, (d - O.t) / 0.12);
      if (O.t >= d) this.once = null;
      else if (k > 0) { const p = sampleClip(C[O.clip], O.t, false, M.tmp2); for (let j = 0; j < N_F; j++) acc[j] += (p[j] - acc[j]) * k; }
    }
    this.applyMocap(relax(acc), M.w);
  }
  // Plays a captured move once over whatever the body is doing (span < 1 plays only its start).
  playOnce(clip, span = 1) { if (!this.basic) this.once = { clip, t: 0, span }; }
  // Sets the joints from one pose (blended with what they hold by w): hips from the pelvis, torso and head from the
  // chest and head turns, then each limb swung so its bones point along the captured directions.
  applyMocap(f, w) {
    const K = this.K, D = MOCAP.data, L0 = this.legs[0], legModel = L0.knee.position.length() + L0.ankle.position.length();
    const k = legModel / D.leg; // captured metres → this rig's own units
    const hp = _va.set(f[0] * D.pelvisY * k, K.hip0.y - (D.pelvisY - f[1] * D.pelvisY) * k, K.hip0.z + f[2] * D.pelvisY * k);
    this.hips.position.lerp(hp.setX(K.hip0.x + hp.x), w);
    const Qp = quatAt(f, 3, new THREE.Quaternion()), Qs = quatAt(f, 7, new THREE.Quaternion()), Qh = quatAt(f, 11, new THREE.Quaternion());
    const set = (o, q) => (w >= 0.999 ? o.quaternion.copy(q) : o.quaternion.slerp(q, w));
    set(this.hips, Qp);
    set(this.torso, _qa.copy(Qp).invert().multiply(Qs));
    set(this.head, _qa.copy(Qs).invert().multiply(Qh));
    const swing = (joint, rest, parentQ, d) => { const local = _vb.copy(d).applyQuaternion(_qc.copy(parentQ).invert()); return set(joint, _qb.setFromUnitVectors(rest, local.normalize())); };
    // Legs: hip and knee point along thigh and shin; the ankle turns the foot as the captured foot turned.
    this.legs.forEach((L, s) => {
      const o = 23 + (L.sx < 0 ? 0 : 6), Qf = quatAt(f, 15 + (L.sx < 0 ? 0 : 4), new THREE.Quaternion());
      swing(L.hip, _va.copy(L.knee.position).normalize(), Qp, dirAt(f, o, new THREE.Vector3()));
      const Qh2 = Qp.clone().multiply(L.hip.quaternion);
      swing(L.knee, _va.copy(L.ankle.position).normalize(), Qh2, dirAt(f, o + 3, new THREE.Vector3()));
      const Qk = Qh2.multiply(L.knee.quaternion);
      set(L.ankle, _qa.copy(Qk).invert().multiply(Qf));
    });
    // Arms from the chest: upper arm, then forearm.
    this.arms.forEach((A) => {
      const o = 35 + (A.sx < 0 ? 0 : 6);
      swing(A.sh, _va.copy(A.el.position).normalize(), Qs, dirAt(f, o, new THREE.Vector3()));
      const Qa = Qs.clone().multiply(A.sh.quaternion);
      swing(A.el, DOWN, Qa, dirAt(f, o + 3, new THREE.Vector3()));
    });
  }
  // Back to the walking pose after riding (the walk animation sets only some of each joint's angles).
  unride() {
    for (const L of this.legs) { L.hip.rotation.set(0, 0, 0); L.knee.rotation.set(0, 0, 0); L.ankle.rotation.set(0, 0, 0); }
    this.torso.rotation.set(0, 0, 0); this.pose.out = 0; this.pose.bob = 0;
  }
  // Height of the ankle joint above the soles when standing (world metres): where an ankle goes over a floor.
  ankleHeight() {
    const L = this.legs[0];
    return (this.K.hip0.y + L.hip.position.y - L.knee.position.length() - L.ankle.position.length()) * this.size;
  }
  // Riding a scooter. The caller places and turns the body (group position and quaternion) and passes world
  // targets: feet = [front ankle, rear ankle] (the left foot leads; the right one kicks off the ground), grips =
  // [left, right] hand points on the bars. drop lowers the hips (metres) so a foot can reach the ground; lean tips
  // the upper body forward; side and twist bend it into a turn (radians, in the body's own frame).
  ride(dt, { grips, feet, floorY = 0, drop = 0, lean = 0.12, side = 0, twist = 0 }) {
    const K = this.K, P = this.pose, k = 1 - Math.exp(-dt * 10);
    P.bob += (-drop / this.size - P.bob) * k; P.lean += (lean - P.lean) * k; P.twist += (twist - P.twist) * k; P.out += (side - P.out) * k;
    this.aimK = 0; if (this.gunKit) this.gunKit.group.visible = false;
    this.hips.position.set(K.hip0.x, K.hip0.y + P.bob, K.hip0.z);
    this.hips.rotation.set(0, P.twist * 0.3, 0);
    this.torso.rotation.set(-P.lean, P.twist * 0.7, P.out);
    this.head.rotation.set(-0.1 - P.lean * 0.6, -P.twist * 0.3, -P.out * 0.8); // eyes stay on the way ahead
    this.group.updateMatrixWorld(true);
    // Legs: two-bone IK from each hip to its ankle target, knees bending forward; the foot is kept flat to the hips.
    this.ikLS ||= [new THREE.Quaternion(), new THREE.Quaternion()]; this.ikLE ||= [new THREE.Quaternion(), new THREE.Quaternion()];
    this.legs.forEach((L, i) => {
      const f = feet?.[L.sx < 0 ? 0 : 1]; if (!f) return;
      const target = this.hips.worldToLocal(f.clone());
      solveArm(L.hip.position, target, _w.set(L.sx * 0.12, 0, -1).clone(), this.ikLS[i], this.ikLE[i], L.knee.position.length(), L.ankle.position.length());
      L.hip.quaternion.copy(this.ikLS[i]); L.knee.quaternion.copy(this.ikLE[i]);
      L.ankle.quaternion.copy(this.ikLS[i]).multiply(this.ikLE[i]).invert();
      if (L.sx > 0) L.ankle.quaternion.premultiply(_q.setFromAxisAngle(UPV, -0.45)); // the back foot turned out, as riders stand
    });
    this.group.updateMatrixWorld(true);
    // Arms: two-bone IK to each grip, elbows out and a little back. The hand bone sits a palm short of the bar.
    this.arms.forEach((A, i) => {
      const g = grips[A.sx < 0 ? 0 : 1]; if (!g) return;
      const target = this.torso.worldToLocal(g.clone());
      target.y += 0.03; target.z += 0.04;
      solveArm(A.sh.position, target, _w.set(A.sx * 0.9, -0.6, 0.6).clone(), this.ikS[i], this.ikE[i], K.L1, K.L2);
      A.sh.quaternion.copy(this.ikS[i]); A.el.quaternion.copy(this.ikE[i]);
    });
    this.applyPose?.(0, 0, 0);
    this.blob.position.set(this.group.position.x, floorY + 0.012, this.group.position.z);
    this.blob.rotation.y = this.group.rotation.y;
    const sc = this.size * K.blob; this.blob.scale.set(sc, 1, sc); this.blob.material.opacity = this.castShadow ? 0.55 : 1;
  }
}

// ---------- Robot ----------
export class Robot extends Rig {
  constructor() {
    super();
    this.kind = 'robot';
    const shell = new THREE.MeshPhysicalMaterial({ name: 'Robot shell', color: '#eceef0', roughness: 0.3, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.15 });
    const joint = new THREE.MeshStandardMaterial({ name: 'Robot joints', color: '#1a1d21', roughness: 0.45, metalness: 0.6 });
    const visor = new THREE.MeshPhysicalMaterial({ name: 'Robot visor', color: '#07090b', roughness: 0.05, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.02 });
    const glow = new THREE.MeshStandardMaterial({ name: 'Robot light', color: '#0a9bea', emissive: '#0a9bea', emissiveIntensity: 2.2, roughness: 0.4 });
    this.mats = [shell, joint, visor, glow];
    const box = (w, h, d, r, m) => { const g = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), m); g.castShadow = false; g.receiveShadow = true; return g; };
    const cap = (r, len, m) => { const g = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 14), m); g.receiveShadow = true; return g; };
    const ball = (r, m) => { const g = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12), m); g.receiveShadow = true; return g; };
    const at = (o, x, y, z) => { o.position.set(x, y, z); return o; };

    const root = (this.group = new THREE.Group()); root.name = '__avatar';
    const hips = (this.hips = at(new THREE.Group(), 0, 0.95, 0)); root.add(hips);
    hips.add(at(box(0.3, 0.14, 0.19, 0.05, joint), 0, 0, 0));
    // Torso
    const torso = (this.torso = at(new THREE.Group(), 0, 0.07, 0)); hips.add(torso);
    torso.add(at(box(0.26, 0.12, 0.17, 0.04, joint), 0, 0.06, 0));
    torso.add(at(box(0.42, 0.42, 0.25, 0.1, shell), 0, 0.34, 0));
    torso.add(at(box(0.2, 0.012, 0.01, 0.004, glow), 0, 0.44, -0.126));
    torso.add(at(box(0.33, 0.06, 0.2, 0.03, joint), 0, 0.57, 0));
    torso.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.1, 14), joint), 0, 0.63, 0));
    // Head
    const head = (this.head = at(new THREE.Group(), 0, 0.7, 0)); torso.add(head);
    head.add(at(box(0.21, 0.25, 0.24, 0.09, shell), 0, 0.11, 0));
    head.add(at(box(0.18, 0.11, 0.03, 0.03, visor), 0, 0.12, -0.112));
    head.add(at(box(0.12, 0.008, 0.008, 0.003, glow), 0, 0.105, -0.128));
    // Arms
    this.arms = [-1, 1].map((sx) => {
      const sh = at(new THREE.Group(), sx * 0.25, 0.5, 0); torso.add(sh);
      sh.add(ball(0.065, joint));
      sh.add(at(cap(0.052, 0.18, shell), sx * 0.01, -0.15, 0));
      const el = at(new THREE.Group(), sx * 0.01, -0.3, 0); sh.add(el);
      el.add(ball(0.045, joint));
      el.add(at(cap(0.044, 0.16, shell), 0, -0.13, 0));
      const hand = at(box(0.07, 0.1, 0.05, 0.02, joint), 0, -0.29, -0.005); el.add(hand);
      return { sh, el, sx };
    });
    // Legs
    this.legs = [-1, 1].map((sx) => {
      const hip = at(new THREE.Group(), sx * 0.1, -0.03, 0); hips.add(hip);
      hip.add(ball(0.07, joint));
      hip.add(at(cap(0.072, 0.26, shell), 0, -0.21, 0));
      const knee = at(new THREE.Group(), 0, -0.43, 0); hip.add(knee);
      knee.add(ball(0.058, joint));
      knee.add(at(cap(0.06, 0.26, shell), 0, -0.21, 0));
      const ankle = at(new THREE.Group(), 0, -0.43, 0); knee.add(ankle);
      ankle.add(at(box(0.1, 0.06, 0.24, 0.025, joint), 0, -0.035, -0.04));
      return { hip, knee, ankle, sx };
    });
    this.blob = blobShadow();
    this.K = { hip0: new THREE.Vector3(0, 0.95, 0), proneY: 0.16, proneZ: 0.32, legScale: 1, armOut: 0.08, armSwing: 1, L1: 0.3, L2: 0.29, blob: 1,
      wingMount: new THREE.Vector3(0, 0.46, 0.14), wingScale: 1.08,
      pivot: new THREE.Vector3(0.1, 0.38, -0.13), // in front of the chest (torso space)
      pivotAds: new THREE.Vector3(0.11, 0.6, -0.05), // aiming: stock in the shoulder, sights at the eye
      pivotProne: new THREE.Vector3(0.09, 0.66, -0.2) }; // lying down: ahead of the face, cheek on the stock
    this.initRig();
    // Built at about 1.96 m; scale the whole robot to ROBOT_HEIGHT. Animation offsets are in its own units.
    root.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(root);
    this.size = ROBOT_HEIGHT / (bb.max.y - bb.min.y);
    root.scale.setScalar(this.size);
    this.eyeY = (0.95 + 0.07 + 0.7 + 0.12) * this.size; // visor height
    this.blob.scale.setScalar(this.size);
  }
}

// ---------- Person (rigged character) ----------
// Bone names in the file carry numeric suffixes (Hips_66); they are matched by their base name.
const base = (n) => n.replace(/_\d+$/, '');
export class Person extends Rig {
  // models/avatar.glb on an ordinary web server; hosts that do not serve .glb files get the same file as base64
  // text (models/avatar.glb.txt).
  static async load(url = './models/avatar.glb') {
    let buf = null;
    try { const r = await fetch(url); if (r.ok) buf = await r.arrayBuffer(); } catch (e) { /* try the text copy */ }
    if (!buf || new Uint32Array(buf.slice(0, 4))[0] !== 0x46546c67) { // 'glTF'
      const r = await fetch(url + '.txt'); if (!r.ok) throw new Error('Avatar file not found');
      const bin = atob((await r.text()).trim()), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      buf = u8.buffer;
    }
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    return new Person(gltf.scene);
  }
  constructor(scene) {
    super();
    this.kind = 'person';
    const root = (this.group = new THREE.Group()); root.name = '__avatar';
    // The character faces +Z (glTF); turn it to face -Z like the walk controller.
    this.model = scene; scene.rotation.y = Math.PI; root.add(scene);
    scene.traverse((o) => {
      if (o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = true; }
      if (o.material) for (const m of [].concat(o.material)) m.userData.noEdit = true;
    });
    root.updateMatrixWorld(true);
    const bones = {}; scene.traverse((o) => { if (o.isBone) bones[base(o.name)] = o; });
    this.bones = bones;
    const need = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
    for (const n of need) if (!bones[n]) throw new Error('Avatar skeleton is missing ' + n);
    // Rest pose of every bone, in the avatar's own frame: position, orientation, and local orientation.
    const rest = new Map(), inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const keep = (o) => {
      const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), p = new THREE.Vector3(), q = new THREE.Quaternion();
      m.decompose(p, q, new THREE.Vector3());
      rest.set(o, { p, q, qInv: q.clone().invert(), local: o.quaternion.clone() });
    };
    scene.traverse((o) => { if (o.isBone) keep(o); });
    if (bones.Hips && bones.Hips.parent && !rest.has(bones.Hips.parent)) keep(bones.Hips.parent);
    this.rest = rest;
    const P = (n) => rest.get(bones[n]).p;
    // Invisible joints that the shared animation moves (same layout as the robot's).
    const at = (parent, pos) => { const o = new THREE.Object3D(); o.position.copy(pos); parent.add(o); return o; };
    const hip0 = P('Hips').clone();
    this.hips = at(root, hip0);
    this.torso = at(this.hips, P('Spine').clone().sub(hip0));
    const torso0 = P('Spine');
    this.head = at(this.torso, P('Neck').clone().sub(torso0));
    const L1 = P('LeftForeArm').distanceTo(P('LeftArm')), forearm = P('LeftHand').distanceTo(P('LeftForeArm'));
    const palm = bones.LeftHandMiddle1 ? P('LeftHandMiddle1').distanceTo(P('LeftHand')) * 0.75 : 0.07;
    this.arms = [-1, 1].map((sx) => {
      const side = sx < 0 ? 'Left' : 'Right';
      const sh = at(this.torso, P(side + 'Arm').clone().sub(torso0));
      const el = at(sh, new THREE.Vector3(0, -L1, 0));
      return { sh, el, sx, side };
    });
    const thigh = P('LeftLeg').distanceTo(P('LeftUpLeg')), shin = P('LeftFoot').distanceTo(P('LeftLeg'));
    this.legs = [-1, 1].map((sx) => {
      const side = sx < 0 ? 'Left' : 'Right';
      const hip = at(this.hips, P(side + 'UpLeg').clone().sub(hip0));
      const knee = at(hip, new THREE.Vector3(0, -thigh, 0));
      const ankle = at(knee, new THREE.Vector3(0, -shin, 0));
      return { hip, knee, ankle, sx, side };
    });
    // Turning each limb bone from its rest pose (arms in an A pose) to hanging straight down, as the animation
    // assumes: the rotation from its rest direction to straight down, in the avatar's frame.
    const dirTo = (a, b) => P(b).clone().sub(P(a)).normalize();
    const straight = (a, b) => new THREE.Quaternion().setFromUnitVectors(dirTo(a, b), DOWN);
    this.fix = {};
    for (const side of ['Left', 'Right']) {
      this.fix[side + 'Arm'] = straight(side + 'Arm', side + 'ForeArm');
      this.fix[side + 'ForeArm'] = straight(side + 'ForeArm', side + 'Hand');
      this.fix[side + 'UpLeg'] = straight(side + 'UpLeg', side + 'Leg');
      this.fix[side + 'Leg'] = straight(side + 'Leg', side + 'Foot');
    }
    // Fingers curl about their own X axis (the axis they already bend about in the rest pose).
    this.fingers = [];
    for (const side of ['Left', 'Right']) for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) for (let j = 1; j <= 3; j++) {
      const b = bones[`${side}Hand${f}${j}`]; if (b) this.fingers.push({ b, side, f, j });
    }
    this.thumbs = ['Left', 'Right'].map((side) => [1, 2, 3].map((j) => bones[`${side}HandThumb${j}`]).filter(Boolean));
    // Measurements for the shared animation (model units: metres before scaling).
    const legLen = thigh + shin;
    this.blob = blobShadow();
    this.K = { hip0, proneY: 0.15, proneZ: 0.3, legScale: legLen / 0.86, armOut: 0.17, armSwing: 0.85, L1, L2: forearm, blob: 0.95,
      wingMount: new THREE.Vector3(0, P('Spine2').y - torso0.y + 0.02, P('Spine2').z - torso0.z + 0.13), wingScale: 1,
      pivot: new THREE.Vector3(0.1, 0.24, -0.25), pivotAds: new THREE.Vector3(0.12, 0.44, -0.12), pivotProne: new THREE.Vector3(0.09, 0.62, -0.18) };
    this.initRig();
    // How each hand holds the blaster, in the gun's own space (barrel along -Z, up +Y): the hand's long axis
    // (wrist to knuckles) and the way the palm faces. Right hand: on the pistol grip, palm against its right side,
    // knuckles forward and up. Left hand: under the handguard, palm up. The arm IK aims the wrist so the palm lands
    // on the grip point.
    const Kit = this.gunKit;
    const hold = (point, H, N) => { H = H.normalize(); N = N.normalize(); return { H, N, wrist: point.clone().addScaledVector(H, -palm).addScaledVector(N, -0.028) }; };
    this.hold = {
      right: hold(Kit.grip.clone().add(new THREE.Vector3(0, 0.012, -0.03)), new THREE.Vector3(0, 0.55, -0.85), new THREE.Vector3(-1, 0, 0)),
      left: hold(Kit.fore.clone(), new THREE.Vector3(0.35, 0.12, -1), new THREE.Vector3(0, 1, 0)),
    };
    // Each hand's own frame: Y from the wrist toward the middle knuckle, Z the side the fingers curl to (the palm).
    this.handBasis = {};
    for (const side of ['Left', 'Right']) {
      const hand = bones[side + 'Hand'], mid = bones[side + 'HandMiddle1'], idx = bones[side + 'HandIndex1'];
      const y = mid ? mid.position.clone().normalize() : new THREE.Vector3(0, 1, 0);
      const z = idx ? new THREE.Vector3(0, 0, 1).applyQuaternion(idx.quaternion) : new THREE.Vector3(0, 0, 1);
      z.addScaledVector(y, -z.dot(y)).normalize();
      const x = new THREE.Vector3().crossVectors(y, z);
      this.handBasis[side] = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).invert();
      if (!hand) delete this.handBasis[side];
    }
    const box = new THREE.Box3().setFromObject(scene);
    this.size = ROBOT_HEIGHT / (box.max.y - box.min.y);
    root.scale.setScalar(this.size);
    this.eyeY = (bones.LeftEye ? P('LeftEye').y : box.max.y * 0.93) * this.size;
    this.blob.scale.setScalar(this.size);
    this.curl = [0.2, 0.2];
    this.applyPose(0, 0, 0);
  }

  handPoint(A, G) { return this.hold[A.sx > 0 ? 'right' : 'left'].wrist.clone().applyQuaternion(G.quaternion).add(G.position); }
  // Carry the joints' rotations over to the skeleton. For a bone B whose parent is P, with rest orientations A
  // (in the avatar's frame) and wanted orientation changes C (also in the avatar's frame):
  //   local(B) = A(P)⁻¹ · C(P)⁻¹ · C(B) · A(B)
  // Bones without a joint of their own move rigidly with their parent (C(B) = C(P)).
  applyPose(ak = 0, ads = 0, prone = 0) {
    const B = this.bones, R = this.rest;
    const qa = (o) => o.quaternion;
    const Q = {};
    Q.Hips = qa(this.hips).clone();
    const tq = qa(this.torso), I = new THREE.Quaternion();
    Q.Spine = Q.Hips.clone().multiply(I.clone().slerp(tq, 0.35));
    Q.Spine1 = Q.Hips.clone().multiply(I.clone().slerp(tq, 0.7));
    Q.Spine2 = Q.Hips.clone().multiply(tq);
    const hq = qa(this.head);
    Q.Neck = Q.Spine2.clone().multiply(I.clone().slerp(hq, 0.45));
    Q.Head = Q.Spine2.clone().multiply(hq);
    const gunQ = ak > 0.001 ? Q.Spine2.clone().multiply(this.gunPivot.quaternion) : null;
    for (const A of this.arms) {
      const sh = Q.Spine2.clone().multiply(qa(A.sh)), el = sh.clone().multiply(qa(A.el));
      Q[A.side + 'Arm'] = sh.multiply(this.fix[A.side + 'Arm']);
      Q[A.side + 'ForeArm'] = el.multiply(this.fix[A.side + 'ForeArm']);
      // Holding the blaster: turn the hand so its palm wraps the grip (blended in as the blaster comes up).
      if (gunQ && this.handBasis[A.side]) {
        const h = this.hold[A.sx > 0 ? 'right' : 'left'];
        const y = h.H.clone().applyQuaternion(gunQ), z = h.N.clone().applyQuaternion(gunQ); z.addScaledVector(y, -z.dot(y)).normalize();
        const x = new THREE.Vector3().crossVectors(y, z);
        const want = new THREE.Quaternion().setFromRotationMatrix(_m4.makeBasis(x, y, z)).multiply(this.handBasis[A.side]); // the hand bone's orientation
        const held = want.multiply(this.rest.get(this.bones[A.side + 'Hand']).qInv); // as a change from rest
        Q[A.side + 'Hand'] = Q[A.side + 'ForeArm'].clone().slerp(held, ak);
      }
    }
    for (const L of this.legs) {
      const hip = Q.Hips.clone().multiply(qa(L.hip)), knee = hip.clone().multiply(qa(L.knee)), ankle = knee.clone().multiply(qa(L.ankle));
      Q[L.side + 'UpLeg'] = hip.multiply(this.fix[L.side + 'UpLeg']);
      Q[L.side + 'Leg'] = knee.multiply(this.fix[L.side + 'Leg']);
      Q[L.side + 'Foot'] = ankle;
    }
    // Walk the skeleton from the top so every bone knows its parent's change.
    const C = new Map(), tmp = new THREE.Quaternion();
    const visit = (b, parentC, parentRest) => {
      const r = R.get(b), name = base(b.name);
      const c = Q[name] || parentC;
      if (Q[name] && parentRest) b.quaternion.copy(parentRest.qInv).multiply(tmp.copy(parentC).invert()).multiply(c).multiply(r.q);
      else b.quaternion.copy(r.local);
      C.set(b, c);
      for (const ch of b.children) if (ch.isBone) visit(ch, c, r);
    };
    const hips = B.Hips, top = hips.parent;
    visit(hips, new THREE.Quaternion(), R.get(top));
    // Hips position: the joint's position, taken into the parent bone's space.
    const hp = this.hips.position.clone();
    top.updateWorldMatrix(true, false);
    const toParent = new THREE.Matrix4().copy(top.matrixWorld).invert().multiply(this.group.matrixWorld);
    hips.position.copy(hp.applyMatrix4(toParent));
    // Hands: relaxed fingers, or wrapped round the grip and foregrip (index finger along the trigger guard).
    const want = [0.22 + 0.55 * ak, 0.22 + 0.95 * ak]; // left hand cupped under the handguard, right hand closed on the grip
    for (let i = 0; i < 2; i++) this.curl[i] = want[i];
    for (const F of this.fingers) {
      const i = F.side === 'Left' ? 0 : 1;
      let a = this.curl[i] * (F.j === 1 ? 0.8 : 1);
      if (F.side === 'Right' && F.f === 'Index') a *= 0.35;
      F.b.quaternion.multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), a));
    }
    this.thumbs.forEach((list, i) => list.forEach((b, j) => b.quaternion.multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), (0.15 + 0.45 * ak) * (j ? 1 : 0.5)))));
    this.group.updateMatrixWorld(true);
  }
}
