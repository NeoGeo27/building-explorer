// Walk mode: third-person robot avatar (or first person) with collision, floor following, jumping,
// a floor-plan minimap, and keyframed camera tours.
import * as THREE from 'three';
import { Robot, Person, AVATARS } from './avatar.js';
import { Combat, makeGun } from './combat.js';
import { Sound, surfaceOf } from './audio.js';
import { Damage } from './damage.js';
import { People } from './people.js';
import { Drive } from './drive.js';
import { storeKey, lsGet, lsSet } from './storage.js';

const up = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), _foot = new THREE.Vector3();
const GRAVITY = 9.81, JUMP_SPEED = 4.3, RADIUS = 0.3, HEIGHT = 1.75, CROUCH_HEIGHT = 1.1, PRONE_HEIGHT = 0.5, STEP = 0.45;
const CRAWL_SPEED = 1.3, CROUCH_SPEED = 2.1;
// Wings (F): each flap adds lift (holding F flaps every FLAP_EVERY s), never above MAX_ALT over what is below.
// With the wings out the fall slows to a glide that sinks at GLIDE_SINK and can be steered at up to GLIDE_SPEED.
const FLAP_LIFT = 3.8, FLAP_EVERY = 0.44, MAX_ALT = 20, WING_GRAVITY = 0.42, GLIDE_SINK = 1.5, GLIDE_SPEED = 6.5, GLIDE_FAST = 9.5;
// X in the air with the wings out: wings fold down along the body and the fall speeds up to DIVE_SINK.
const DIVE_SINK = 9;
// Third-person framing: the camera looks at a point above the robot's eyes, close enough that the robot shows
// from the waist up. Blaster drawn (PUBG style): over the right shoulder, robot on the left third.
// Aiming with the right mouse button: tighter over the shoulder and zoomed in (longer focal length).
const VIEW_LIFT = 0.22, SHOULDER_LIFT = 0.12, ADS_LIFT = 0.04;
const SHOULDER_OFFSET = 0.55, SHOULDER_DIST = 1.65, ADS_OFFSET = 0.48, ADS_DIST = 1.3, ADS_ZOOM = 1.8;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
// Turning with the pointer free, instead of captured. A fast sweep is given more turn per pixel so a long turn
// costs less screen, and holding against the edge of the window keeps the turn going once the pointer can go no
// further. Between them the avatar turns as far as it likes without the browser's capture banner.
// The curve runs from below 1 to above it: a slow sweep is damped for steadier aiming, a fast one amplified so
// a long turn costs less screen. Three turned out to be slippery at the top and 1.0 too quick at the bottom.
const SLOW_GAIN = 0.78, DRAG_GAIN = 2.2, GAIN_FROM = 5, GAIN_TO = 26;   // px per mousemove event
const EDGE_PX = 44, EDGE_RATE = 300;                // px of edge that pushes, and px/s of turn at full push
// Source-engine (Counter-Strike) style movement constants, in metres.
const FRICTION = 5.2, STOP_SPEED = 1.9, ACCEL = 6.5, AIR_ACCEL = 12, AIR_CAP = 0.8;

export class Walk extends EventTarget {
  constructor(viewer, ui) {
    super();
    this.v = viewer; this.ui = ui;
    // speed: walking pace; holding Shift runs at about twice that.
    this.active = false; this.eye = 1.6; this.speed = 1.6; this.sprint = 2.4; /* a stroll (1.6 m/s), and a jog with Shift (3.8 m/s) */ this.sens = 1; this.crouchK = 0; this.proneK = 0;
    this.thirdPerson = true; this.camDist = 1.9; this.aiming = false; this.adsK = 0;
    this.yaw = 0; this.pitch = 0; this.orbitYaw = 0; // orbitYaw: the camera swung round the avatar by a left drag
    this.vel = new THREE.Vector3(); this.keys = {}; this.joy = new THREE.Vector2();
    this.pos = new THREE.Vector3(); this.vy = 0; this.grounded = true; this.facing = 0; this.floorY = 0;
    this.camPos = new THREE.Vector3(); this.camTarget = new THREE.Vector3();
    // Avatar: the rigged person (loaded in the background) or the robot, which stands in until the person is ready.
    this.robots = { robot: new Robot() };
    this.robot = this.robots.robot; this.robot.setVisible(false);
    viewer.scene.add(this.robot.group, this.robot.blob);
    this.avatarKind = lsGet(storeKey('avatar')) || 'person';
    this.wingKind = lsGet(storeKey('wings')) || 'fairy';
    if (this.wingKind !== 'fairy') this.setWings(this.wingKind);
    this.avatarFailed = new Set(); this.avatarLoading = null;
    this.loadAvatar(this.avatarKind); // only the figure actually in use is fetched
    // Blaster: G draws or puts it away (you always start without it); left mouse fires, hold for automatic;
    // T sprays the logo.
    this.combat = new Combat(viewer);
    // Synthesised sound for shots, impacts, footsteps, jumps, stances, the blaster and the spray can.
    this.sound = new Sound(); this.stepDist = 0; this.stepSide = 0; this.stance = 'stand'; this.roomAt = 0;
    this.combat.onImpact = (e, r) => {
      if (r?.broke) this.sound.shatter(e.point, r.big ?? 0.5);
      else if (r?.blew) return; // the figure's own break-apart sound plays instead
      else this.sound.impact(e.point, e.glass ? 'glass' : r?.car ? 'car' : r?.figure ? 'figure' : surfaceOf({ object: e.object, material: e.material }));
    };
    // Breakable glass, walls and vehicles, when switched on. R repairs everything.
    this.damage = new Damage(viewer, this.combat, this.sound);
    this.combat.damage = this.damage;
    this.damage.onShake = (k) => this.shake(k);
    // Standing people in the model, rigged automatically, stroll about (people.js).
    this.people = new People(viewer, this.damage, this);
    // Cars placed from the object library can be driven: E gets in and out (drive.js).
    this.drive = new Drive(this);
    this.armed = false; this.trigger = false; this.cool = 0; this.sprayCool = 0; this.wingsOut = false; this.flapCool = 0;
    // Opt back in to pinning the cursor while steering, at the price of the browser's Esc banner. Reading it can
    // throw where site data is blocked, and the answer only matters per browser, so a failure just means off.
    // Capture is opt-in: the gain ramp and the edge push below do the job it was there for, without the banner.
    this.capture = lsGet(storeKey('walkCapture')) === '1';
    this.turnGain = +lsGet(storeKey('turnGain')) || DRAG_GAIN;
    this.turnSlow = +lsGet(storeKey('turnSlow')) || SLOW_GAIN;
    this.edgeRate = +lsGet(storeKey('edgeRate')) || EDGE_RATE;
    this.avatarShadow = lsGet(storeKey('avatarShadow')) !== '0';
    this.spread = 0.003; this.punch = 0; this.punchYaw = 0; this.shoulderK = 0; this.vmRecoil = 0; this.bob = 0;
    this.vm = makeGun(); this.vm.group.scale.setScalar(0.7); this.vm.group.visible = false; this.vm.group.name = '__viewmodel';
    viewer.scene.add(this.vm.group);
    this.crosshair = null; this.gapPx = -1;
    const el = viewer.renderer.domElement;
    addEventListener('keydown', (e) => {
      if (!this.active || e.target.closest('input,textarea,select')) return;
      this.keys[e.code] = true;
      if (!e.repeat) {
        if (e.code === 'KeyQ') this.setThirdPerson(!this.thirdPerson);
        else if (e.code === 'KeyE') { if (this.seat) { this.standUp(); return; } if (!this.drive.car && !this.drive.near && (this.use?.() || this.sitDown())) return; this.drive.toggle(); } // stand up; a door in reach; a seat; else a vehicle
        else if (e.code === 'KeyH' && this.drive.active) { this.hornAt = performance.now(); this.drive.honk(true); }
        else if (this.drive.active) { /* in a car: the other keys are for walking */ }
        else if (e.code === 'KeyF') this.flap();
        else if (e.code === 'KeyT') this.sprayNow();
        else if (e.code === 'KeyG') this.setArmed(!this.armed);
        else if (e.code === 'KeyR' && this.damage.count) { this.damage.repair(); this.dispatchEvent(new CustomEvent('notice', { detail: 'Everything repaired.' })); }
        if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !isMac && !this.warnedCtrl && !(navigator.keyboard && document.fullscreenElement)) {
          this.warnedCtrl = true;
          this.dispatchEvent(new CustomEvent('notice', { detail: 'Ctrl crouches. Careful: the browser closes the tab on Ctrl+W, so crouch-walk forward with C, or go fullscreen where Ctrl+W is safe.' }));
        }
      }
      // Ctrl and Alt are movement keys here: keep browser shortcuts (Ctrl+S, Ctrl+D, Alt menus) from firing.
      if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code) || e.ctrlKey || e.altKey || e.code.startsWith('Alt')) e.preventDefault();
    });
    addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
      // H is the horn while it is held. A flick of it - under a quarter of a second, the way you would flash
      // someone - works the headlamps instead, so the one key does both until they have a key each.
      if (e.code === 'KeyH') {
        this.drive.honk(false);
        if (this.hornAt && performance.now() - this.hornAt < 250 && this.drive.active) {
          const on = this.drive.toggleHeadlamps();
          this.dispatchEvent(new CustomEvent('notice', { detail: on ? 'Headlamps on.' : 'Headlamps off.' }));
        }
        this.hornAt = 0;
      }
      if (this.active && e.code.startsWith('Alt')) e.preventDefault(); // releasing Alt would focus the browser menu
    });
    addEventListener('blur', () => { this.bothHeld = false; this.hornAt = 0; this.drive?.honk(false); this.keys = {}; this.trigger = false; this.aiming = false; this.steer = null; el.classList.remove('nocursor'); });
    // The mouse stays free in walk mode. Holding the right button steers: the cursor is hidden while it is held
    // and comes back on release. A short right click, without steering, talks to whoever is under the cursor
    // ('interact'). With the blaster drawn, the left button fires and holding the right one also aims.
    //
    // Steering captures the pointer, which is what lets the avatar keep turning past the point where the cursor
    // would have run into the edge of the screen, and what puts the cursor back exactly where it went when the
    // button comes up. The browser charges its own "press Esc to show your cursor" banner for that, and there is
    // no way to refuse it: Chrome dropped the pointer-lock permission it once planned, so there is no grant to
    // remember either.
    //
    // What can be avoided is asking for it when it is not needed. The lock is taken on the first movement, not
    // on the press, so a right click that only talks to somebody never takes one and never shows the banner.
    // The couple of pixels the cursor travels before the lock lands are not worth noticing. Setting
    // walkCapture off in browser storage turns capture off for anyone who would rather have no banner and
    // accept turning that stops at the edge of the screen.
    // Both buttons held: walk forward, steering with the mouse (as in many games).
    const both = (e) => { const was = this.bothHeld; this.bothHeld = this.active && (e.buttons & 3) === 3 && !this.drive.active; if (this.bothHeld && !was) this.faceCamera(); };
    el.addEventListener('mousedown', (e) => {
      if (!this.active) return;
      both(e);
      if (e.button === 2) {
        this.steer = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
        this.faceCamera(); // steering turns the avatar to where the camera looks
        el.classList.add('nocursor');   // out of the way at once; the lock follows on the first movement
        if (this.armed && !this.drive.active) this.setAiming(true);
        return;
      }
      if (e.button !== 0 || this.drive.active || !this.armed || this.clickTool) return;
      this.trigger = true; this.cool = Math.min(this.cool, 0);
    });
    addEventListener('mouseup', (e) => {
      both(e);
      if (e.button === 0) this.trigger = false;
      if (e.button !== 2 || !this.steer) return;
      const st = this.steer; this.steer = null;
      this.setAiming(false);
      el.classList.remove('nocursor');
      if (document.pointerLockElement) document.exitPointerLock();
      if (this.active && st.moved < 6 && performance.now() - st.t < 450) this.dispatchEvent(new CustomEvent('interact', { detail: { x: st.x, y: st.y } }));
    });
    el.addEventListener('contextmenu', (e) => { if (this.active) e.preventDefault(); });
    document.addEventListener('pointerlockchange', () => { const was = this.locked; this.locked = document.pointerLockElement === el; if (was && !this.locked) this.unlockedAt = performance.now(); this.dispatchEvent(new Event('lock')); });
    document.addEventListener('mousemove', (e) => {
      if (!this.active) return;
      // Steering: captured, or (if the browser refused to capture so soon after the last release) by plain movement.
      if (this.locked || this.steer) {
        // Only now is this a turn rather than a click, so this is where the lock is worth its banner. A refusal
        // is fine: movementX keeps arriving uncaptured, so steering carries on, bounded by the window.
        if (this.steer && !this.locked && this.capture && !this.steer.asked) { this.steer.asked = true; this.requestLock(); }
        let dx = e.movementX, dy = e.movementY;
        if (this.steer && !this.locked) {
          // More turn per pixel the faster the sweep. A careful adjustment stays at its normal gain, so aiming
          // and lining up a shot are unaffected; only the long sweeps that would run out of screen are helped.
          const g = this.turnSlow + (this.turnGain - this.turnSlow)
            * THREE.MathUtils.smoothstep(Math.hypot(dx, dy), GAIN_FROM, GAIN_TO);
          dx *= g; dy *= g;
          this.steer.cx = e.clientX; this.steer.cy = e.clientY;   // where to push from, once it runs out of room
        }
        this.look(dx, dy);
        if (this.steer) this.steer.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      }
    });
    el.addEventListener('wheel', (e) => { if (!this.active || !this.thirdPerson) return; e.preventDefault(); this.camDist = THREE.MathUtils.clamp(this.camDist * (1 + Math.sign(e.deltaY) * 0.1), 1.2, 8); this.dirty = true; }, { passive: false });
    let drag = null;
    el.addEventListener('pointerdown', (e) => {
      // this.steer counts as captured here: without a pointer lock to suppress it, a left press during a
      // right-button steer would otherwise start an orbit drag on top of the turn.
      if (!this.active || this.locked || this.steer) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return; // the right button steers (above)
      if (e.pointerType === 'mouse' && this.armed && !this.clickTool) return; // the left button fires (unless measuring)
      if (e.pointerType === 'touch' && e.clientX < innerWidth * 0.4 && this.ui.joystick) return;
      // A left drag with the mouse swings the camera round the avatar (the avatar keeps facing its way); a touch
      // drag turns the view as before.
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId, orbit: e.pointerType === 'mouse' && !this.drive.active };
      if (e.pointerType === 'mouse') el.classList.add('grabbing'); // the open hand closes while dragging the view
    });
    addEventListener('pointermove', (e) => { if (!drag || e.pointerId !== drag.id) return; const dx = (e.clientX - drag.x) * 1.4, dy = (e.clientY - drag.y) * 1.4; if (drag.orbit) this.orbit(dx, dy); else this.look(dx, dy); drag.x = e.clientX; drag.y = e.clientY; });
    addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.id) { drag = null; el.classList.remove('grabbing'); } });
    this.orbiting = () => !!drag?.orbit;
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
  }

  get feet() { return this.pos.y; }
  set feet(y) { this.pos.y = y; }

  // Held against the edge of the window, the turn carries on, the way dragging to the edge of a map keeps it
  // scrolling. This has to run per frame rather than off mousemove: once the pointer is pinned against the glass
  // the mouse reports no more movement, and that is exactly the moment the turn needs to continue.
  // Held against the edge of the window, the turn carries on, the way dragging to the edge of a map keeps it
  // scrolling. This has to run per frame rather than off mousemove: once the pointer is pinned against the glass
  // the mouse reports no more movement, and that is exactly the moment the turn needs to continue.
  //
  // Both edges are measured from the canvas. Measured from the window they were not the same thing: the view is
  // not flush with the window, so a docked panel left one side's band sitting off the view while the other's lay
  // on it, and that side alone picked up an assist.
  edgeTurn(dt) {
    const st = this.steer;
    if (!st || this.locked || st.cx === undefined) return;
    const b = this.v.renderer.domElement.getBoundingClientRect();
    const push = (v, lo, hi) => Math.max(0, lo + EDGE_PX - v) - Math.max(0, v - (hi - EDGE_PX));
    const ax = push(st.cx, b.left, b.right), ay = push(st.cy, b.top, b.bottom);
    if (!ax && !ay) return;
    const r = this.edgeRate * dt / EDGE_PX;
    this.look(-ax * r, -ay * r);
  }

  look(dx, dy) {
    // Slower turning while zoomed in, in proportion to the zoom, so the aim stays steady.
    const k = 0.0022 * this.sens * (this.baseFocal ? this.baseFocal / this.v.S.cam.focal : 1);
    this.yaw -= dx * k;
    const lo = this.thirdPerson ? -1.25 : -1.5, hi = this.thirdPerson ? 0.7 : 1.5;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * k, lo, hi);
    this.dirty = true;
  }

  // Swing the camera round the avatar without turning it (left drag). Up and down tilts the view as usual.
  orbit(dx, dy) {
    const k = 0.0022 * this.sens;
    this.orbitYaw = THREE.MathUtils.euclideanModulo(this.orbitYaw - dx * k + Math.PI, Math.PI * 2) - Math.PI;
    this.look(0, dy);
  }
  // The avatar turns to face where the camera looks (on steering or drawing the blaster).
  faceCamera() { if (!this.orbitYaw) return; this.yaw += this.orbitYaw; this.orbitYaw = 0; this.dirty = true; }

  setThirdPerson(on) {
    this.thirdPerson = on;
    if (on) this.pitch = Math.min(this.pitch, 0.4) - 0.12;
    this.robot.setVisible(on && this.active && (!this.drive.active || !!this.drive.car?.spec.bike));
    this.v.shadowsDirty();
    this.dirty = true; this.snapCam = true;
    this.dispatchEvent(new Event('change'));
  }

  jump() { this.wantJump = true; }
  // F: open the wings and flap. Lift is limited so the flight never goes above MAX_ALT over what is below.
  flap() {
    if (!this.active || this.flapCool > 0 || this.proneK > 0.3) return;
    const pos = this.pos, floor = this.floorBelow(pos.x, pos.y, pos.z) ?? pos.y, alt = pos.y - floor;
    this.flapCool = FLAP_EVERY;
    this.wingsOut = true; this.groundFor = 0;
    const room = Math.max(0, MAX_ALT - alt), most = Math.sqrt(2 * GRAVITY * WING_GRAVITY * room); // fastest climb that tops out at the limit
    this.vy = Math.min(Math.max(this.vy, 0) + FLAP_LIFT, 6, most);
    if (this.grounded && this.vy > 0.2) { this.grounded = false; pos.y += 0.03; }
    this.robot.flap();
    this.sound.flap?.(pos.clone().setY(pos.y + 1.3), alt < 0.3);
    this.dirty = true;
  }
  // Switch the third-person avatar ('person' or 'robot'). The pose carries over.
  // Which wings the avatars fly with: 'fairy' (see-through) or 'angel' (feathered, loaded the first time).
  async setWings(kind) {
    this.wingKind = kind;
    lsSet(storeKey('wings'), kind);
    try { await Promise.all(Object.values(this.robots).map((r) => r.setWings(kind))); }
    catch (err) { console.warn('Wings could not be loaded.', err); this.wingKind = 'fairy'; for (const r of Object.values(this.robots)) r.setWings('fairy'); this.dispatchEvent(new CustomEvent('wingsfailed')); }
    this.v.shadowsDirty?.(); this.dirty = true; this.v.requestRender();
    this.dispatchEvent(new Event('change'));
  }
  // Fetch one avatar's file. The robot stands in until it arrives, and it takes over by itself if it is still
  // the one chosen by then.
  loadAvatar(id) {
    const A = AVATARS.find((a) => a.id === id);
    if (!A || !A.file || this.robots[id] || this.avatarLoading === id) return;
    this.avatarLoading = id;
    Person.load(A.file).then((p) => {
      this.avatarLoading = null; this.robots[id] = p;
      // Compile its materials now (skinned shaders), so entering walk mode does not stall.
      try { p.setVisible(true); this.v.renderer.compileAsync?.(p.group, this.v.camera, this.v.scene)?.catch?.(() => {}); } catch (e) { /* compiled on first use instead */ }
      p.setVisible(false);
      if (this.wingKind !== 'fairy') p.setWings(this.wingKind).catch(() => {});
      if (this.avatarKind === id) this.setAvatar(id); else this.dispatchEvent(new Event('change'));
    }).catch((err) => {
      this.avatarLoading = null; this.avatarFailed.add(id);
      console.warn('Avatar could not be loaded; using the robot.', err);
      this.dispatchEvent(new Event('change'));
    });
  }
  setAvatar(kind) {
    this.avatarKind = kind;
    lsSet(storeKey('avatar'), kind);
    if (!this.robots[kind]) { this.loadAvatar(kind); this.dispatchEvent(new Event('change')); return; }
    const next = this.robots[kind]; if (next === this.robot) { this.dispatchEvent(new Event('change')); return; }
    const prev = this.robot, vis = prev.group.visible;
    this.v.scene.remove(prev.group, prev.blob); prev.setVisible(false);
    next.aimK = prev.aimK; next.aimPoint = prev.aimPoint; next.group.position.copy(prev.group.position); next.group.rotation.copy(prev.group.rotation);
    this.robot = next; this.v.scene.add(next.group, next.blob); next.setVisible(vis); next.setCastShadow(this.avatarShadow); this.v.shadowsDirty();
    this.dirty = true; this.v.requestRender();
    this.dispatchEvent(new Event('change'));
  }
  // A blast nearby kicks the view (k 0–1).
  shake(k) {
    if (!this.active || k <= 0) return;
    this.punch += (0.03 + Math.random() * 0.04) * k; this.punchYaw += (Math.random() - 0.5) * 0.08 * k;
    this.shakeT = 0.6 * k; this.shakeK = k; this.dirty = true;
  }
  // Footsteps every stride (the same stride the robot's walk cycle uses), stance changes, room or open air.
  updateSounds(dt, before, proneWant, crouchWant) {
    const S = this.sound, pos = this.pos;
    if (!S.on && !this.v.snowPrints?.on) return; // steps also leave footprints in snow
    const stance = proneWant ? 'prone' : crouchWant ? 'crouch' : 'stand';
    if (S.on && stance !== this.stance) {
      S.stance(pos.clone().setY(pos.y + 0.6), stance === 'prone' || (stance === 'crouch' && this.stance === 'stand'), stance === 'prone' || this.stance === 'prone');
      this.stance = stance;
    }
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const gait = this.proneK > 0.5 ? 'crawl' : this.crouchK > 0.5 ? 'crouch' : hs > 3.4 ? 'run' : 'walk';
    // First person: a natural cadence (steps a second) for the gait, so the stride grows with the speed.
    const cadence = gait === 'crawl' ? 1.6 : gait === 'crouch' ? 2.2 : gait === 'run' ? 2.8 : 1.9;
    const stride = Math.max(0.3, hs / cadence);
    this.gait = gait;
    // Seen from behind, steps land when a foot of the avatar actually touches down (footContacts); in first person,
    // and while crawling, they follow the distance covered.
    if (this.thirdPerson && gait !== 'crawl') { this.stepDist = stride * 0.55; }
    else if (this.grounded && hs > 0.3) {
      this.stepDist += Math.hypot(pos.x - before.x, pos.z - before.z);
      if (this.stepDist >= stride) {
        this.stepDist = Math.min(this.stepDist - stride, stride * 0.5);
        this.stepSide ^= 1;
        const hit = this.v.rayHit(new THREE.Vector3(pos.x, pos.y + 0.3, pos.z), DOWN, 1);
        const side = this.stepSide ? 0.12 : -0.12;
        this.stepped(new THREE.Vector3(pos.x + Math.cos(this.facing) * side, pos.y + 0.05, pos.z - Math.sin(this.facing) * side), hit, gait, this.stepSide);
      }
    } else if (this.grounded) this.stepDist = stride * 0.55; // the first step comes soon after starting off
    if (!S.on) return;
    this.roomAt -= dt;
    if (this.roomAt <= 0) { this.roomAt = 0.6; S.setInterior(this.v.isInterior(new THREE.Vector3(pos.x, pos.y + 1.4, pos.z)) ? 1 : 0); }
  }
  // A step sound each time a foot of the avatar comes down onto the floor: its height above the lowest point either
  // foot reached lately, rising past LIFT marks it as in the air, falling back under PLANT is the heel strike.
  footContacts(dt) {
    const R = this.robot, S = this.sound, F = (this.footState ||= { up: [false, false], lo: Infinity, t: 0 });
    F.t += dt;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if ((!S.on && !this.v.snowPrints?.on) || !this.grounded || this.gait === 'crawl' || hs < 0.3) { F.up[0] = F.up[1] = false; F.lo = Infinity; return; }
    const LIFT = 0.04, PLANT = 0.018;
    R.group.updateMatrixWorld(true);
    const h = R.legs.map((L) => L.ankle.getWorldPosition(_foot).y - this.floorY);
    F.lo = Math.min(F.lo + dt * 0.05, ...h); // drifts up slowly, so it follows slopes and stairs
    R.legs.forEach((L, i) => {
      const rel = h[i] - F.lo;
      if (rel > LIFT) F.up[i] = true;
      else if (F.up[i] && rel < PLANT && F.t > 0.12) {
        F.up[i] = false; F.t = 0;
        const at = L.ankle.getWorldPosition(new THREE.Vector3());
        const hit = this.v.rayHit(new THREE.Vector3(at.x, this.floorY + 0.3, at.z), DOWN, 1);
        this.stepped(at.setY(this.floorY + 0.05), hit, this.gait, i);
      }
    });
  }
  // A foot coming down: its sound, and in snow its print (side 0 left, 1 right).
  stepped(at, hit, gait, side) {
    if (this.sound.on) this.sound.step(at, surfaceOf(hit), gait, side);
    this.v.snowPrints?.add(at.x, at.z, this.facing, side, gait);
  }
  bodyHeight() { const h = HEIGHT - (HEIGHT - CROUCH_HEIGHT) * this.crouchK; return h + (PRONE_HEIGHT - h) * this.proneK; }

  setAiming(on) {
    on = on && this.armed && this.active;
    if (on === this.aiming) return;
    this.aiming = on; this.dirty = true;
    this.sound.aim?.(on);
  }
  setArmed(on) {
    if (this.active && on !== this.armed) { this.sound.ensure(); this.sound.draw(on); }
    this.armed = on; this.trigger = false;
    if (!on) this.aiming = false;
    this.dirty = true;
    this.dispatchEvent(new Event('change'));
  }

  // Where the centre of the view points at: from the camera, starting level with the robot in third person.
  viewRay() {
    const cam = this.v.camera; cam.updateMatrixWorld();
    const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    const origin = cam.position.clone();
    if (this.thirdPerson) origin.addScaledVector(dir, Math.max(0, (this.curDist ?? 0) - 0.2));
    return { origin, dir };
  }
  // Current inaccuracy (radians): recoil spread from firing, plus moving and jumping, less when crouched.
  inaccuracy() {
    const hs = Math.hypot(this.vel.x, this.vel.z);
    let a = this.spread + Math.min(0.03, hs * 0.0045) + (this.grounded ? 0 : 0.03);
    if (this.proneK > 0.5) a *= 0.45; else if (this.crouchK > 0.5) a *= 0.65;
    return a * (1 - 0.5 * this.adsK); // aiming halves the spread
  }
  fire() {
    const cam = this.v.camera, { origin, dir } = this.viewRay();
    const a = this.inaccuracy();
    if (a > 0) {
      const r = a * Math.sqrt(Math.random()), t = Math.random() * Math.PI * 2;
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), upv = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      dir.addScaledVector(right, Math.cos(t) * r).addScaledVector(upv, Math.sin(t) * r).normalize();
    }
    let muzzle;
    if (this.thirdPerson && this.robot.group.visible) muzzle = this.robot.muzzleWorld();
    else if (this.vm.group.visible) muzzle = this.vm.muzzle.getWorldPosition(new THREE.Vector3());
    else muzzle = cam.position.clone().addScaledVector(dir, 0.3).add(new THREE.Vector3(0, -0.1, 0));
    this.combat.shoot(muzzle, origin, dir);
    this.sound.shot(muzzle);
    this.robot.recoil = 1; this.vmRecoil = 1;
    this.punch += 0.01 + Math.random() * 0.006; this.punchYaw += (Math.random() - 0.5) * 0.008;
    this.spread = Math.min(0.05, this.spread + 0.006);
    this.dirty = true;
  }
  sprayNow() {
    if (!this.active || this.sprayCool > 0) return;
    const { origin, dir } = this.viewRay();
    const reach = this.thirdPerson ? new THREE.Vector3(this.pos.x, this.pos.y + 1.4, this.pos.z) : this.v.camera.position.clone();
    const facing = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const r = this.combat.spray(origin, dir, reach, facing);
    if (r === 'ok') { this.sprayCool = 0.6; this.sound.spray(this.combat.lastSpray); }
    const msg = { far: 'Get closer to a wall or floor to spray.', none: 'Aim at a wall or floor to spray.', loading: 'The spray is still being prepared. Try again in a moment.' }[r];
    if (msg) this.dispatchEvent(new CustomEvent('notice', { detail: msg }));
  }
  updateWeapon(dt) {
    if (this.shakeT > 0) { this.shakeT -= dt; const a = 0.012 * this.shakeK * Math.max(0, this.shakeT); this.punch += (Math.random() - 0.5) * a; this.punchYaw += (Math.random() - 0.5) * a; }
    const k = Math.exp(-dt * 9), had = Math.abs(this.punch) + Math.abs(this.punchYaw) > 1e-4 || this.vmRecoil > 0.002;
    this.punch *= k; this.punchYaw *= k; this.vmRecoil *= Math.exp(-dt * 16);
    this.cool -= dt; this.sprayCool -= dt;
    if (!this.trigger) this.spread = Math.max(0.003, this.spread - dt * 0.09);
    const sk = this.shoulderK;
    this.shoulderK += ((this.armed && this.thirdPerson ? 1 : 0) - this.shoulderK) * Math.min(1, dt * 8);
    // Aim zoom: ease the focal length between the walking lens and ADS_ZOOM times it.
    const ak = this.adsK;
    this.adsK += ((this.aiming && this.armed ? 1 : 0) - this.adsK) * Math.min(1, dt * 12);
    if (Math.abs(this.adsK - ak) > 1e-4 && this.baseFocal) {
      this.v.S.cam.focal = this.baseFocal * (1 + (ADS_ZOOM - 1) * this.adsK); this.v.applyFocal();
    }
    if (this.armed && this.trigger && this.cool <= 0) { this.fire(); this.cool = 0.1; }
    if (this.crosshair) {
      const fov = THREE.MathUtils.degToRad(this.v.camera.fov);
      const gap = Math.round((3 + Math.tan(this.inaccuracy()) / Math.tan(fov / 2) * (this.v.height / 2)) * 2) / 2;
      if (gap !== this.gapPx) { this.gapPx = gap; this.crosshair.style.setProperty('--gap', `${gap}px`); }
      this.crosshair.classList.toggle('armed', this.armed);
      this.crosshair.classList.toggle('ads', this.adsK > 0.5);
    }
    return had || Math.abs(this.shoulderK - sk) > 1e-4 || Math.abs(this.adsK - ak) > 1e-4;
  }

  floorAt(pos, from = 0.9) {
    const o = pos.clone(); o.y += from;
    const h = this.v.rayHit(o, DOWN, from + 6);
    return h ? h.point.y : null;
  }
  // Highest walkable surface within a step's reach above the feet, searching far below.
  floorBelow(x, y, z) {
    const h = this.v.rayHit(new THREE.Vector3(x, y + STEP + 0.05, z), DOWN, 200);
    if (h) return h.point.y;
    // Past the edge of the model and the site disc: the site's ground level carries on as open ground.
    const g = Math.min(this.v.bounds?.min.y ?? 0, 0);
    return y + STEP >= g ? g : null;
  }

  enter(start) {
    const v = this.v, cam = v.camera;
    let pos;
    if (start) pos = new THREE.Vector3().fromArray(start);
    else {
      const c = cam.position.clone();
      const fc = this.floorAt(c, 0.05);
      if (fc !== null && c.y - fc > 0.3 && c.y - fc < 3.2) pos = c;
      else {
        const d = new THREE.Vector3(); cam.getWorldDirection(d);
        const hit = v.rayHit(c, d, 2000);
        pos = hit ? hit.point.clone() : v.controls.target.clone();
        const back = c.clone().sub(pos).setY(0);
        if (back.lengthSq() > 0.01) pos.addScaledVector(back.normalize(), 2.5);
        pos.y = (hit ? hit.point.y : pos.y) + 0.2;
      }
    }
    const fy = this.floorAt(pos, 0.3) ?? this.floorAt(pos, 60);
    this.pos.set(pos.x, fy ?? 0, pos.z);
    this.floorY = this.pos.y; this.vy = 0; this.grounded = true; this.vel.set(0, 0, 0);
    const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    this.yaw = Math.atan2(-dir.x, -dir.z); this.facing = this.yaw; this.orbitYaw = 0; this.snapFacing = true;
    this.pitch = this.thirdPerson ? -0.12 : 0; this.crouchK = 0; this.proneK = 0;
    this.armed = false; this.trigger = false; this.shoulderK = 0; this.robot.aimK = 0; this.robot.aimPoint = null;
    this.sound.ensure(); this.stepDist = 0; this.stance = 'stand'; this.roomAt = 0;
    this.active = true; v.walking = true; v.controls.enabled = false;
    this.robot.setVisible(this.thirdPerson);
    this.dirty = true; this.snapCam = true; v.requestRender();
    this.prevFocal = v.S.cam.focal; v.S.cam.focal = Math.min(v.S.cam.focal, 24); v.applyFocal(); this.baseFocal = v.S.cam.focal;
    this.aiming = false; this.adsK = 0; this.wingsOut = false; this.flapCool = 0;
    this.robot.setCastShadow(this.avatarShadow); v.shadowsDirty();
    this.dispatchEvent(new Event('change'));
  }
  setAvatarShadow(on) {
    this.avatarShadow = on;
    lsSet(storeKey('avatarShadow'), on ? '1' : '0');
    for (const r of Object.values(this.robots)) r.setCastShadow(on);
    this.v.shadowsDirty();
  }

  exit() {
    if (!this.active) return;
    if (this.seat) this.standUp();
    if (this.drive.active) this.drive.getOut(true);
    const v = this.v;
    this.active = false; v.walking = false; this.trigger = false; this.aiming = false; this.adsK = 0;
    this.robot.setVisible(false); this.vm.group.visible = false; this.wingsOut = false;
    this.steer = null; v.renderer.domElement.classList.remove('nocursor');
    v.shadowsDirty(); // take the avatar's shadow away
    if (document.pointerLockElement) document.exitPointerLock();
    const dir = new THREE.Vector3(); v.camera.getWorldDirection(dir);
    v.controls.target.copy(this.thirdPerson ? this.camTarget : v.camera.position.clone().addScaledVector(dir, 2.5));
    v.controls.enabled = true; v.controls.update();
    v.requestRender();
    this.keys = {};
    this.drive.near = null; this.drive.emit();
    this.dispatchEvent(new Event('change'));
  }

  requestLock() { this.sound.ensure(); try { const p = this.v.renderer.domElement.requestPointerLock(); p && p.catch && p.catch(() => {}); } catch (e) { /* not available */ } }

  update(rawDt) {
    if (!this.active) return;
    const dt = Math.min(rawDt, 0.05);
    this.edgeTurn(dt);
    // Plants are walk-through and drive-through: every movement and camera ray in here skips them.
    this.v.passPlants = true;
    try { this.step(dt); } finally { this.v.passPlants = false; }
  }
  step(dt) {
    if (this.drive.active) { this.drive.update(dt); return; }
    if (this.seat) { this.sitStep(dt); return; }
    const v = this.v, cam = v.camera, k = this.keys, pos = this.pos;
    // Shift runs, C (or X) crouches. Ctrl is avoided because Ctrl+W closes the browser tab.
    const runKey = k.ShiftLeft || k.ShiftRight || this.joy.length() > 0.92, crouchKey = k.ControlLeft || k.ControlRight || k.KeyC || k.KeyX, proneKey = k.AltLeft || k.AltRight; // the touch pad pushed to its edge runs
    // X while gliding dives instead of crouching.
    this.diving = this.wingsOut && !this.grounded && !!k.KeyX;
    let proneWant = proneKey ? 1 : 0;
    let crouchWant = !proneWant && crouchKey && !this.diving ? 1 : 0;
    if (!proneWant && this.proneK > 0.05) {
      // Getting up from a crawl needs headroom: stay down, or come up only to a crouch.
      if (v.rayHit(new THREE.Vector3(pos.x, pos.y + PRONE_HEIGHT - 0.05, pos.z), up, CROUCH_HEIGHT - PRONE_HEIGHT + 0.1)) proneWant = 1;
      else if (v.rayHit(new THREE.Vector3(pos.x, pos.y + PRONE_HEIGHT - 0.05, pos.z), up, HEIGHT - PRONE_HEIGHT + 0.1)) crouchWant = 1;
    }
    const pk = this.proneK; this.proneK += (proneWant - this.proneK) * Math.min(1, dt * 4.5);
    if (Math.abs(this.proneK - pk) > 1e-4) this.dirty = true;
    if (!crouchWant && !proneWant && this.crouchK > 0.05) {
      // Stay crouched if there is no headroom to stand.
      const head = v.rayHit(new THREE.Vector3(pos.x, pos.y + CROUCH_HEIGHT - 0.05, pos.z), up, HEIGHT - CROUCH_HEIGHT + 0.1);
      if (head) crouchWant = 1;
    }
    const ck = this.crouchK; this.crouchK += (crouchWant - this.crouchK) * Math.min(1, dt * 12);
    if (Math.abs(this.crouchK - ck) > 1e-4) this.dirty = true;
    const f = Math.min(1, (k.KeyW || k.ArrowUp || this.bothHeld ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) + this.joy.y);
    // Flying: A and D (or the arrows) turn the flight left and right instead of sidestepping; holding the right
    // mouse button and dragging steers too. Either way the avatar itself turns to face the new way and flies
    // there (its heading and its motion turn together, banking into the turn), and the camera swings round
    // behind it a moment later, so the turn is seen.
    const flying = this.wingsOut && !this.grounded;
    const turnKeys = (k.KeyA || k.ArrowLeft ? 1 : 0) - (k.KeyD || k.ArrowRight ? 1 : 0);
    const sd = flying ? 0 : (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0) + this.joy.x;
    const wrap = (a) => THREE.MathUtils.euclideanModulo(a + Math.PI, Math.PI * 2) - Math.PI;
    if (flying) {
      if (!this.wasFlying || this.flyHead === undefined) this.flyHead = this.yaw;
      const mouseSteer = !!(this.steer || this.locked);
      let dHead = turnKeys ? dt * 1.6 * turnKeys : 0;
      if (mouseSteer) dHead += wrap(this.yaw - this.flyHead) * Math.min(1, dt * 6); // the avatar follows the drag
      if (dHead) { this.flyHead += dHead; this.vel.applyAxisAngle(up, dHead); this.dirty = true; }
      // The camera comes round behind (unless the mouse is steering it, or the view was swung by a left drag).
      if (!mouseSteer && !this.orbiting?.()) {
        const d = wrap(this.flyHead - this.yaw);
        if (Math.abs(d) > 1e-4) { this.yaw += d * Math.min(1, dt * 2.6); this.dirty = true; }
      }
      const rate = dt > 0 ? dHead / dt : 0;
      this.bank = (this.bank || 0) + (THREE.MathUtils.clamp(rate * 0.3, -0.5, 0.5) - (this.bank || 0)) * Math.min(1, dt * 5);
    } else {
      this.bank = 0;
      if (k.ArrowLeft) { this.yaw += dt * 2.2; this.dirty = true; } if (k.ArrowRight) { this.yaw -= dt * 2.2; this.dirty = true; }
    }
    this.wasFlying = flying;
    const heading = flying ? this.flyHead : this.yaw;
    const fwd = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading));
    const right = new THREE.Vector3().crossVectors(fwd, up);
    const wish = fwd.clone().multiplyScalar(f).add(right.clone().multiplyScalar(sd));
    const wl = wish.length(); if (wl > 1e-4) wish.divideScalar(wl);
    const gliding = this.wingsOut && !this.grounded;
    let maxSpeed = gliding ? (runKey ? GLIDE_FAST : GLIDE_SPEED) : proneWant ? CRAWL_SPEED : crouchWant ? Math.min(CROUCH_SPEED, this.speed) : runKey ? this.speed * this.sprint : this.speed;
    if (this.aiming) maxSpeed = Math.min(maxSpeed, this.speed * 0.65); // no running while aiming
    const wishSpeed = wl > 1e-4 ? maxSpeed * Math.min(1, wl / 0.8) : 0; // full pace a little before the pad's edge
    const vel = this.vel;
    const accelerate = (wishSpeed2, accel) => {
      const cur = vel.x * wish.x + vel.z * wish.z, add = wishSpeed2 - cur;
      if (add <= 0) return;
      const a = Math.min(accel * wishSpeed2 * dt, add);
      vel.x += a * wish.x; vel.z += a * wish.z;
    };
    if (this.grounded) {
      // Ground friction, then acceleration toward the wished direction: crisp starts and stops.
      const sp = Math.hypot(vel.x, vel.z);
      // The stop speed scales down for slow stances, or friction would cancel the push when crouching or crawling.
      const stop = Math.min(STOP_SPEED, maxSpeed * 0.7);
      if (sp > 1e-4) { const drop = Math.max(sp, stop) * FRICTION * dt, ns = Math.max(sp - drop, 0); vel.x *= ns / sp; vel.z *= ns / sp; }
      accelerate(wishSpeed, ACCEL);
    } else if (gliding) {
      // Gliding: steer with the movement keys, keep momentum, a little air drag.
      const drag = Math.exp(-dt * 0.35); vel.x *= drag; vel.z *= drag;
      accelerate(wishSpeed, 1.6);
    } else {
      // Air control: a small capped acceleration, which allows Counter-Strike style air strafing.
      accelerate(Math.min(wishSpeed, AIR_CAP), AIR_ACCEL);
    }
    vel.y = 0;
    const before = pos.clone();
    const height = this.bodyHeight();
    const step = vel.clone().multiplyScalar(dt);
    if (step.lengthSq() > 1e-10) {
      // Collide at knee, waist and head height and slide along walls (velocity is clipped too, as in CS).
      let blocked = false;
      for (let iter = 0; iter < 2; iter++) {
        const len = step.length(); if (len < 1e-6) break;
        const dir = step.clone().normalize();
        let hit = null;
        for (const hgt of [STEP + 0.05, Math.min(1.0, height - 0.25), height - 0.08]) {
          const h = v.rayHit(new THREE.Vector3(pos.x, pos.y + hgt, pos.z), dir, len + RADIUS);
          if (h && h.face && (!hit || h.distance < hit.distance)) hit = h;
        }
        if (!hit) break;
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld); n.y = 0;
        if (n.lengthSq() < 1e-4) break;
        n.normalize();
        const into = step.dot(n);
        if (into < 0) { step.addScaledVector(n, -into); const vi = vel.dot(n); if (vi < 0) vel.addScaledVector(n, -vi); blocked = true; }
        const room = Math.max(0, hit.distance - RADIUS);
        if (iter === 1 && step.length() > room) step.setLength(room);
      }
      pos.x += step.x; pos.z += step.z;
      if (blocked && step.lengthSq() < 1e-10) { vel.x = 0; vel.z = 0; }
    }
    // Vertical: jumping, gravity, steps up to 0.45 m, landing.
    if ((k.Space || this.wantJump) && this.grounded && !this.jumpHeld && this.proneK < 0.3) { this.vy = JUMP_SPEED; this.grounded = false; this.jumpHeld = true; this.sound.jump(pos.clone().setY(pos.y + 0.5)); }
    if (!k.Space) this.jumpHeld = false;
    this.wantJump = false;
    const floor = this.floorBelow(pos.x, pos.y, pos.z);
    if (this.grounded) {
      if (floor === null || pos.y - floor > 0.06) { this.grounded = false; this.vy = 0; }
      else if (floor > pos.y) pos.y += (floor - pos.y) * Math.min(1, dt * 14);
      else pos.y = floor;
    }
    // Holding F keeps flapping.
    this.flapCool -= dt;
    if (k.KeyF && this.flapCool <= 0) this.flap();
    if (!this.grounded) {
      if (this.wingsOut && this.diving) {
        // Diving: wings tucked, falling fast (but not a free fall, so the landing is survivable).
        if (this.vy > -DIVE_SINK) this.vy = Math.max(-DIVE_SINK, this.vy - GRAVITY * 1.2 * dt);
      } else if (this.wingsOut) {
        // Wings carry most of the weight: a slow fall that settles into a steady glide.
        if (this.vy > -GLIDE_SINK) this.vy = Math.max(-GLIDE_SINK, this.vy - GRAVITY * WING_GRAVITY * dt);
        else this.vy += (-GLIDE_SINK - this.vy) * Math.min(1, dt * 3); // opened while falling fast: brake to the glide
        if (floor !== null && pos.y - floor >= MAX_ALT) this.vy = Math.min(this.vy, 0);
      } else this.vy -= GRAVITY * dt;
      if (this.vy > 0) {
        const top = this.bodyHeight() + 0.02;
        const ceil = v.rayHit(new THREE.Vector3(pos.x, pos.y + top - 0.2, pos.z), up, 0.2 + this.vy * dt);
        if (ceil) this.vy = 0;
      }
      pos.y += this.vy * dt;
      if (floor !== null && pos.y <= floor) {
        if (this.vy < -2.5) this.robot.land = Math.min(1, -this.vy / 5);
        if (this.vy < -1.5) this.sound.land(pos.clone(), Math.min(1, -this.vy / 8), surfaceOf(v.rayHit(new THREE.Vector3(pos.x, floor + 0.3, pos.z), DOWN, 1)));
        pos.y = floor; this.vy = 0; this.grounded = true; this.groundFor = 0;
      } else if (floor === null && pos.y < (v.bounds?.min.y ?? 0) - 30) {
        pos.set(before.x, (v.bounds?.max.y ?? 0) + 1, before.z); this.vy = 0;
      }
    }
    if (floor !== null) this.floorY = floor;
    if (floor !== null && pos.y > floor + MAX_ALT + 0.05) pos.y -= Math.min(pos.y - floor - MAX_ALT, 3 * dt); // flew off a roof: ease down to the limit
    if (this.grounded) this.groundFor = (this.groundFor || 0) + dt;
    if (this.wingsOut && this.grounded && this.groundFor > 0.7) { this.wingsOut = false; this.dirty = true; } // fold the wings after landing
    // The body turns to the way it walks: sideways (A, D) or on a diagonal it faces along the path. Backing up it
    // keeps facing ahead, and with the blaster drawn it faces where you aim (strafing).
    const hv = Math.hypot(vel.x, vel.z);
    // In the air the avatar faces its heading (it turns with A, D or the steering mouse).
    let want = flying ? this.flyHead : this.yaw;
    if (!flying && !this.armed && !this.aiming && hv > 0.35 && this.grounded !== null) {
      const fv = vel.x * -Math.sin(this.yaw) + vel.z * -Math.cos(this.yaw);
      if (fv > -0.25 * hv) want = Math.atan2(-vel.x, -vel.z);
    }
    // Holding the laser measurer: turn to face the point being measured.
    const aimAt = this.tool && this.robot?.aimPoint;
    if (aimAt) { const dx = aimAt.x - pos.x, dz = aimAt.z - pos.z; if (dx * dx + dz * dz > 0.09) want = Math.atan2(-dx, -dz); }
    if (this.facing === undefined || this.snapFacing) { this.facing = want; this.snapFacing = false; }
    const turn = THREE.MathUtils.euclideanModulo(want - this.facing + Math.PI, Math.PI * 2) - Math.PI;
    this.facing += turn * Math.min(1, dt * 9);
    const fwdSpeed = vel.x * -Math.sin(this.facing) + vel.z * -Math.cos(this.facing);
    const sideSpeed = vel.x * Math.cos(this.facing) - vel.z * Math.sin(this.facing);
    const moved = pos.distanceToSquared(before) > 1e-12;
    this.updateSounds(dt, before, proneWant, crouchWant);
    this.drive.scan(dt); // a car close enough to get into?
    let animating = false;
    if (this.thirdPerson) {
      this.robot.group.position.copy(pos);
      this.robot.group.rotation.set(0, this.facing, 0);
      if (this.bank) { this.robot.group.rotation.z = this.bank; this.robot.group.rotation.order = 'YXZ'; }
      animating = this.robot.update(dt, { fwd: fwdSpeed, side: sideSpeed, airborne: !this.grounded, vy: this.vy, crouch: this.crouchK, prone: this.proneK, ads: this.adsK, floorY: this.floorY, feetY: pos.y, armed: this.armed || !!this.tool, fly: this.wingsOut, dive: this.diving, look: this.pitch + (this.thirdPerson ? 0.12 : 0) });
      this.footContacts(dt);
      // The avatar casts a real sun shadow: redraw the shadow map while it moves.
      if (this.avatarShadow && (animating || moved)) v.shadowsDirty(true);
    }
    this.hspeed = Math.hypot(vel.x, vel.z);
    // A swung camera drifts back behind the avatar once it moves off (not while the drag holds it).
    if (this.orbitYaw && (this.drive.active || this.armed)) { this.faceCamera(); }
    else if (this.orbitYaw && this.hspeed > 0.3 && !this.orbiting?.()) {
      this.orbitYaw *= Math.exp(-dt * 2.5); if (Math.abs(this.orbitYaw) < 1e-3) this.orbitYaw = 0;
      this.dirty = true;
    }
    const weapon = this.updateWeapon(dt);
    if (!moved && !this.dirty && !animating && !this.camMoving && !weapon) return;
    const turned = this.dirty; // looked around, changed view, was shaken
    this.dirty = false;
    this.placeCamera(dt);
    // Only real movement switches to the fast drawing mode. Standing still (the figure breathing, the blaster
    // swaying) keeps full quality, so ambient occlusion and the other fine effects stay on.
    if (moved || turned || this.camMoving || this.hspeed > 0.05 || !this.grounded) v.markMotion();
    v.requestRender();
    this.dispatchEvent(new Event('move'));
  }

  // ---------- Sitting ----------
  // A seat near the walker: a level surface at sitting height (sofa, chair, bench, stool, the end of a bed) with
  // room above it, found with rays straight down around the walker. It faces away from a backrest if it has one,
  // else out towards where the walker stands.
  findSeat() {
    const v = this.v, pos = this.pos, floor = this.floorY, down = new THREE.Vector3(0, -1, 0), up = new THREE.Vector3(0, 1, 0);
    const surface = (x, z) => { const h = v.rayHit(new THREE.Vector3(x, floor + 1.05, z), down, 1.2); return h && h.face && Math.abs(h.face.normal.clone().transformDirection(h.object.matrixWorld).y) > 0.85 ? h.point.y : (h ? -1 : null); };
    let best = null;
    for (let r = 0.3; r <= 1.5; r += 0.3) for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2, x = pos.x + Math.cos(ang) * r, z = pos.z + Math.sin(ang) * r;
      const y = surface(x, z); if (y === null || y < 0) continue;
      const hgt = y - floor; if (hgt < 0.3 || hgt > 0.62) continue;
      // Wide enough to sit on: the same height 15 cm away all round.
      let ok = 0, sx = x, sz = z;
      for (const [dx, dz] of [[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]]) { const y2 = surface(x + dx, z + dz); if (y2 !== null && Math.abs(y2 - y) < 0.04) { ok++; sx += dx * 0.25; sz += dz * 0.25; } }
      if (ok < 4) continue;
      if (v.rayHit(new THREE.Vector3(x, y + 0.05, z), up, 0.75)) continue; // under a table or shelf
      const d = Math.hypot(x - pos.x, z - pos.z);
      if (!best || d < best.d) best = { d, p: new THREE.Vector3(sx, y, sz) };
    }
    if (!best) return null;
    // Facing: away from the side that rises highest (the backrest); with none, towards the walker.
    let back = null, top = 0;
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2, dx = Math.cos(ang), dz = Math.sin(ang);
      const h = v.rayHit(new THREE.Vector3(best.p.x + dx * 0.42, floor + 1.4, best.p.z + dz * 0.42), down, 1.4);
      const rise = h ? h.point.y - best.p.y : -1;
      if (rise > 0.18 && rise < 0.9 && rise > top) { top = rise; back = new THREE.Vector3(dx, 0, dz); }
    }
    const front = back ? back.clone().negate() : new THREE.Vector3(pos.x - best.p.x, 0, pos.z - best.p.z).normalize();
    return { p: best.p, front, yaw: Math.atan2(-front.x, -front.z), floor };
  }
  sitDown() {
    if (this.seat || this.drive.active || this.armed || !this.grounded) return false;
    const s = this.findSeat(); if (!s) return false;
    const R = this.robot, hipH = (R.K?.hip0?.y || 0.9) * (R.size || 1);
    // Hips on the seat a little back from its middle, so the knees come over its front edge.
    s.body = s.p.clone().addScaledVector(s.front, -0.08); s.body.y = s.p.y + 0.06 - hipH;
    s.from = this.pos.clone(); s.k = 0;
    this.seat = s; this.vel.set(0, 0, 0); this.vy = 0; this.crouchK = 0; this.proneK = 0; this.wingsOut = false;
    this.yaw = s.yaw; this.orbitYaw = 0; this.dirty = true;
    this.dispatchEvent(new CustomEvent('notice', { detail: 'Sitting. Drag with the left mouse button to look around; press E to stand up.' }));
    return true;
  }
  standUp() {
    const s = this.seat; if (!s) return;
    this.seat = null;
    this.pos.copy(s.p).addScaledVector(s.front, 0.5); this.pos.y = s.floor; this.floorY = s.floor; this.grounded = true;
    this.facing = s.yaw; this.dirty = true; this.snapCam = true;
  }
  sitStep(dt) {
    const v = this.v, s = this.seat;
    s.k = Math.min(1, s.k + dt * 3);
    this.pos.lerpVectors(s.from, s.body, s.k * s.k * (3 - 2 * s.k));
    this.facing = s.yaw; this.vel.set(0, 0, 0); this.hspeed = 0;
    let animating = s.k < 1;
    if (this.thirdPerson) {
      this.robot.group.position.copy(this.pos); this.robot.group.rotation.set(0, s.yaw, 0);
      if (this.robot.update(dt, { sit: 1, floorY: s.floor, feetY: s.floor, look: this.pitch + 0.12 })) animating = true;
      if (this.avatarShadow && animating) v.shadowsDirty(true);
    }
    if (!this.dirty && !animating && !this.camMoving) return;
    this.dirty = false; this.placeCamera(dt);
    v.markMotion(); v.requestRender(); this.dispatchEvent(new Event('move'));
  }

  placeCamera(dt) {
    const cam = this.v.camera, pos = this.pos;
    const pitch = THREE.MathUtils.clamp(this.pitch + this.punch, -1.5, 1.5), yaw = this.yaw + this.orbitYaw + this.punchYaw;
    if (!this.thirdPerson) {
      const eye = this.eye - (HEIGHT - CROUCH_HEIGHT) * 0.85 * this.crouchK;
      cam.position.set(pos.x, pos.y + eye + (0.38 - eye) * this.proneK, pos.z);
      cam.rotation.set(pitch, yaw, 0, 'YXZ');
      cam.updateMatrixWorld();
      this.camMoving = false;
      this.sound.listen(cam);
      // First-person blaster in the lower right, with a little walk bob and recoil kick.
      const vm = this.vm.group, show = this.armed && this.active;
      vm.visible = show;
      if (show) {
        const hs = this.hspeed || 0; this.bob += dt * hs * 2.2;
        const amp = Math.min(1, hs / 3) * (this.grounded ? 1 : 0.3);
        // Aiming brings the sights to the centre of the view.
        const ad = this.adsK, bobK = amp * (1 - 0.7 * ad);
        vm.position.set(0.1 * (1 - ad) + Math.cos(this.bob) * 0.006 * bobK, -0.125 + 0.047 * ad + Math.abs(Math.sin(this.bob)) * 0.007 * bobK, -0.24 + 0.03 * ad + this.vmRecoil * 0.04).applyMatrix4(cam.matrixWorld);
        vm.quaternion.copy(cam.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.02 * (1 - ad) + 0.1 * this.vmRecoil, 0.06 * (1 - ad), 0)));
        vm.updateMatrixWorld(true);
      }
      return;
    }
    this.vm.group.visible = false;
    // Third person: rigidly attached behind the shoulders (no lag, so aim follows the mouse exactly);
    // pulls in when a wall or ceiling is in the way and eases back out.
    const sk = this.shoulderK, ad = this.adsK * sk, stand = this.robot.eyeY - 0.42 * this.crouchK;
    const lift = VIEW_LIFT + (SHOULDER_LIFT - VIEW_LIFT) * sk + (ADS_LIFT - SHOULDER_LIFT) * ad;
    const target = new THREE.Vector3(pos.x, pos.y + stand + (0.42 - stand) * this.proneK + lift, pos.z);
    // Blaster drawn: PUBG-style over-the-right-shoulder view. The camera moves right and closer, so the robot
    // sits on the left of the screen and the crosshair has a clear view of the target. Aiming tightens it.
    if (sk > 0.001) {
      const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      let off = SHOULDER_OFFSET * sk + (ADS_OFFSET - SHOULDER_OFFSET) * ad;
      const side = this.v.rayHit(target, right, off + 0.2, { skipGlass: true });
      if (side) off = Math.max(0, Math.min(off, side.distance - 0.2));
      target.addScaledVector(right, off);
    }
    const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const back = dir.clone().negate();
    let dist = this.camDist + (Math.min(this.camDist, SHOULDER_DIST) - this.camDist) * sk;
    dist += (Math.min(dist, ADS_DIST) - dist) * ad;
    const hit = this.v.rayHit(target, back, dist + 0.25, { skipGlass: true });
    if (hit) dist = Math.max(0.35, hit.distance - 0.25);
    if (this.snapCam || dist < (this.curDist ?? dist)) this.curDist = dist;
    else this.curDist = Math.min(dist, this.curDist + dt * 5);
    this.snapCam = false;
    this.camMoving = Math.abs(this.curDist - dist) > 1e-3;
    this.camTarget.copy(target);
    this.camPos.copy(target).addScaledVector(back, this.curDist);
    dist = this.curDist;
    cam.position.copy(this.camPos);
    cam.lookAt(this.camTarget);
    cam.updateMatrixWorld();
    this.sound.listen(cam);
    this.robot.setVisible(dist > 0.7);
    // The robot points its gun at whatever the crosshair is on.
    if (this.armed) {
      const { origin, dir: d } = this.viewRay();
      const h = this.v.rayHit(origin, d, 300);
      this.robot.aimPoint = h ? h.point : origin.addScaledVector(d, 80);
    }
  }
}

// Average colour of a texture (sRGB, 0–1), measured once on a tiny canvas.
const AVG = new WeakMap();
function avgTexture(tex) {
  const im = tex.image; if (!im) return null;
  if (AVG.has(im)) return AVG.get(im);
  let c = null;
  try {
    const cv = document.createElement('canvas'); cv.width = cv.height = 8;
    const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 8, 8);
    const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 40) continue; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    if (n) c = new THREE.Color(r / n / 255, g / n / 255, b / n / 255);
  } catch { c = null; }
  AVG.set(im, c); return c;
}

// Floor-plan minimap: the model cut a little above a floor, viewed from above.
// Works in walk mode (follows the walker) and in orbit mode (follows the camera). Click it to go there.
// Which floor: if the model has floor levels (Scene › Floor levels), the level the walker or camera is on;
// otherwise the floor found under the walker. It changes by itself when you move to another storey, and each
// level's plan is kept once drawn, so going back to it is instant.
export class Minimap extends EventTarget {
  constructor(viewer, walk, canvas, box) {
    super();
    this.v = viewer; this.walk = walk; this.canvas = canvas; this.box = box; this.ctx = canvas.getContext('2d');
    this.pinned = false; this.closed = false; this.level = null; this.img = null; this.zoom = 32;
    this.cache = new Map(); this.key = null; this.name = ''; this.cutY = 0; this.checked = 0;
    walk.addEventListener('move', () => this.draw());
    walk.addEventListener('change', () => this.update(true));
    viewer.addEventListener('model', () => { this.cache.clear(); this.img = null; this.level = null; this.update(true); });
    viewer.addEventListener('frame', () => { if (this.shown) this.draw(); });
    viewer.controls.addEventListener('end', () => this.checkLevel());
    viewer.addEventListener('flyend', () => this.checkLevel());
    // The north mark in its corner switches the map between north up and turning with the viewer (kept per
    // browser); anywhere else a double-click takes you there (a single click does nothing, so a stray one is safe).
    this.headingUp = lsGet(storeKey('mapOrient')) === 'heading';
    canvas.addEventListener('click', (e) => { if (e.detail === 1 && this.onNorth(e)) this.toggleOrient(); });
    canvas.addEventListener('dblclick', (e) => { e.preventDefault(); if (!this.onNorth(e)) this.jump(e); });
    // The ripple follows the pointer (the pin's tip) over the map; not over the north mark or while panning.
    const ripple = box.querySelector('.mm-ripple');
    canvas.addEventListener('pointermove', (e) => {
      const north = this.onNorth(e);
      if (!this.panning) canvas.style.cursor = north ? 'url(cursors/pointer.png) 12 3, pointer' : '';
      const aim = !north && !this.panning && e.pointerType === 'mouse';
      box.classList.toggle('is-aiming', aim);
      if (aim && ripple) { const r = box.getBoundingClientRect(); ripple.style.translate = `${e.clientX - r.left}px ${e.clientY - r.top}px`; }
    });
    canvas.addEventListener('pointerleave', () => box.classList.remove('is-aiming'));
    // Right-drag pans the map to look around. It comes back to you as soon as you move on (or the view moves), or
    // when you press on the 3D view again.
    this.pan = new THREE.Vector2(); this.panFrom = null;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 2) return;
      e.preventDefault(); e.stopPropagation();
      canvas.setPointerCapture(e.pointerId);
      this.panning = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (!this.panFrom) this.panFrom = this.centre().clone();
      canvas.style.cursor = 'url(cursors/grabbing.png) 16 16, grabbing';
    });
    canvas.addEventListener('pointermove', (e) => {
      const P = this.panning; if (!P || e.pointerId !== P.id) return;
      const r = canvas.getBoundingClientRect(), w = this.lastWin || this.win(), a = -(this.lastAng || 0);
      const dx = ((e.clientX - P.x) / r.width) * w.s, dy = ((e.clientY - P.y) / r.height) * w.s; // metres on the map as shown
      P.x = e.clientX; P.y = e.clientY;
      // turned back to the ground's axes; the map follows the pointer, so the window moves the other way
      this.pan.x -= dx * Math.cos(a) - dy * Math.sin(a); this.pan.y -= dx * Math.sin(a) + dy * Math.cos(a);
      this.draw();
    });
    const end = (e) => { if (this.panning?.id !== e.pointerId) return; this.panning = null; canvas.style.cursor = ''; if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    viewer.renderer.domElement.addEventListener('pointerdown', () => this.recentre());
    // The mouse wheel zooms the map in and out (kept per browser); it never scrolls the page or the 3D view.
    this.zf = 1; { const z = parseFloat(lsGet(storeKey('mapZoom'))); if (z > 0) this.zf = z; }
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }
  wheel(e) {
    e.preventDefault(); e.stopPropagation();
    if (!this.rect) return;
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const k = Math.exp(THREE.MathUtils.clamp(dy, -200, 200) * 0.0018);
    // From 6 m across up to the whole plan.
    const most = Math.max(this.rect.w, this.rect.d) / 32, least = 6 / 32;
    const zf = THREE.MathUtils.clamp(this.zf * k, least, Math.max(1, most));
    if (zf === this.zf) return;
    this.zoom *= zf / this.zf; this.zf = zf; // straight away, not eased
    lsSet(storeKey('mapZoom'), String(zf));
    this.draw();
  }

  // The canvas point (its own pixels) under a pointer event, and whether that is on the north mark.
  canvasAt(e) { const r = this.canvas.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * this.canvas.width, ((e.clientY - r.top) / r.height) * this.canvas.height]; }
  onNorth(e) { const [cx, cy] = this.canvasAt(e); return Math.hypot(cx - (this.canvas.width - 30), cy - 30) < 26; }
  toggleOrient() {
    this.headingUp = !this.headingUp;
    lsSet(storeKey('mapOrient'), this.headingUp ? 'heading' : 'north');
    this.canvas.setAttribute('aria-label', this.headingUp ? 'Floor plan, turning with your view. Click the north mark to lock north up.' : 'Floor plan, north up. Click the north mark to turn it with your view.');
    this.draw();
  }
  // The point the map is centred on: the walker, or the point the camera orbits.
  centre() { return this.walk.active ? this.walk.pos : this.v.controls.target; }
  recentre() { if (!this.panFrom && !this.panning) return; this.pan.set(0, 0); this.panFrom = null; this.panning = null; this.draw(); }
  get shown() { return !this.box.hidden; }
  setPinned(on) { this.pinned = on; this.update(true); }
  // Walk mode shows the map unless it was closed (the ✕ on the map, or the Floor plan button).
  setClosed(on) { this.closed = on; this.update(true); }
  update(force) {
    const show = !!this.v.model && (this.walk.active ? !this.closed : this.pinned);
    this.box.hidden = !show;
    if (show && (force || !this.img)) this.checkLevel(true);
    this.dispatchEvent(new Event('change'));
  }

  // Floor under the walker, or under the orbit target.
  floorY() {
    // In the air (a jump, a glide) it is the floor below that counts, so the plan does not flicker on the way.
    if (this.walk.active) return this.walk.grounded ? this.walk.feet : this.walk.floorBelow(this.walk.pos.x, this.walk.pos.y, this.walk.pos.z);
    const t = this.v.controls.target;
    const h = this.v.rayHit(new THREE.Vector3(t.x, t.y + 0.3, t.z), new THREE.Vector3(0, -1, 0), 50);
    return h ? h.point.y : (this.v.bounds?.min.y ?? 0);
  }
  // The model's own floor levels, lowest first (empty: follow the floor underfoot).
  levels() {
    const L = this.v.S.plan?.levels;
    return Array.isArray(L) ? L.filter((l) => l && Number.isFinite(l.y)).slice().sort((a, b) => a.y - b.y) : [];
  }
  // The height that decides the storey: the walker's feet; in orbit mode the camera, or the point it orbits
  // when the camera is up above the roof looking down.
  refY() {
    if (this.walk.active) return this.floorY() + 0.35;
    const c = this.v.camera.position, b = this.v.bounds;
    return b && c.y > b.max.y + 0.5 ? this.v.controls.target.y + 0.5 : c.y;
  }
  // The level that height is on: the highest one at or below it.
  pick() {
    const Ls = this.levels(); if (!Ls.length) return null;
    const y = this.refY(); let L = Ls[0];
    for (const l of Ls) if (l.y <= y) L = l;
    return L;
  }
  // The plans drawn so far are out of date (levels edited, things hidden or shown).
  invalidate() { this.cache.clear(); this.key = null; if (this.shown) this.checkLevel(true); }
  checkLevel(force) {
    if (!this.shown) return;
    this.checked = performance.now();
    const L = this.pick();
    if (L) {
      const cut = L.y + (L.cut > 0 ? L.cut : 1.2), key = L.y.toFixed(2) + '|' + cut.toFixed(2);
      if (!force && key === this.key && this.img) return;
      const c = force ? null : this.cache.get(key);
      if (c) Object.assign(this, c);
      else {
        this.bake(L.y, cut);
        this.cache.set(key, { img: this.img, rect: this.rect, src: this.src, solid: this.solid, level: this.level, cutY: this.cutY });
        if (this.cache.size > 10) this.cache.delete(this.cache.keys().next().value);
      }
      this.key = key; this.name = this.levels().length > 1 ? (L.name || '') : '';
      this.draw();
      return;
    }
    const y = this.floorY();
    if (force || !this.img || this.key || this.level === null || Math.abs(y - this.level) > 1.0) { this.key = null; this.name = ''; this.bake(y); this.draw(); }
  }

  bake(feet, cutY = feet + 1.2) {
    const v = this.v; if (!v.bounds || !v.model) return;
    this.level = feet; this.cutY = cutY;
    const ext = new THREE.Box3(), tmp = new THREE.Box3();
    v.model.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.userData.landscape || o.userData.isGround || !v.visibleChain(o)) return;
      tmp.setFromObject(o);
      if (tmp.min.y <= cutY && tmp.max.y >= feet - 0.5) ext.union(tmp);
    });
    const b = ext.isEmpty() ? v.bounds : ext;
    const S = 1024, pad = 2;
    const x0 = b.min.x - pad, z0 = b.min.z - pad, w = b.max.x - b.min.x + pad * 2, d = b.max.z - b.min.z + pad * 2;
    const size = Math.max(w, d, 4);
    const rect = { x0: x0 + (w - size) / 2, z0: z0 + (d - size) / 2, w: size, d: size };
    const cx = rect.x0 + size / 2, cz = rect.z0 + size / 2;
    const top = Math.max(v.bounds.max.y, cutY) + 20;
    const cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 0.1, top + 50);
    cam.position.set(cx, top, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz);
    const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), cutY);
    // Plan rendering: each object in its own (texture-averaged) colour seen from straight above, cut 1.2 m over
    // the floor. Cut walls show as dark poché (their back faces), outlines are traced where colours change, and
    // a storey below (2 m or more down) is dimmed.
    const compile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <fog_vertex>', '#include <fog_vertex>\nvWP = (modelMatrix * vec4(transformed,1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('vec4 diffuseColor = vec4( diffuse, opacity );',
        `float below = smoothstep(${(feet - 3.2).toFixed(3)}, ${(feet - 1.8).toFixed(3)}, vWP.y);
         vec3 c = diffuse;
         c = mix(c * 0.35 + vec3(0.04), c, below);
         vec4 diffuseColor = vec4( gl_FrontFacing ? c : vec3(0.07, 0.08, 0.09), opacity );`);
    };
    const plans = new Map(), key = 'plan' + feet.toFixed(3);
    const planFor = (col) => {
      const k = col.getHex(); let m = plans.get(k);
      if (!m) { m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }); m.color.copy(col); m.onBeforeCompile = compile; m.customProgramCacheKey = () => key; plans.set(k, m); }
      return m;
    };
    const tint = new THREE.Color();
    const colourOf = (m) => {
      if (!m) return tint.setRGB(0.8, 0.8, 0.8);
      const c = (m.color ? m.color.clone() : new THREE.Color(1, 1, 1)).convertLinearToSRGB();
      const t = m.map && avgTexture(m.map); if (t) c.multiply(t);
      if (m.emissive && !m.map && c.r + c.g + c.b < 0.05) c.copy(m.emissive).convertLinearToSRGB();
      if (m.transparent || m.transmission > 0) c.lerp(new THREE.Color(0.37, 0.62, 0.78), 0.75); // water and tinted glass read as blue
      return tint.copy(c).lerp(new THREE.Color(1, 1, 1), 0.18);
    };
    const rt = new THREE.WebGLRenderTarget(S, S, { samples: 4 });
    const r = v.renderer, sc = v.scene;
    const prev = { bg: sc.background, fog: sc.fog, sky: v.sky.visible, g: v.groundMesh.visible, tm: r.toneMapping, st: v.stars.visible, clip: r.clippingPlanes };
    sc.background = null; sc.fog = null; v.sky.visible = false; v.groundMesh.visible = false; v.stars.visible = false;
    r.clippingPlanes = [cut];
    // Only the building and site: no effects, marks, avatar, people, or the car being driven (they move about).
    const hidden = [], hooked = [];
    const driven = this.walk.drive?.active ? this.walk.drive.car?.node : null;
    sc.traverse((o) => {
      if (!o.visible || o === v.modelRoot) return;
      const skip = o.isPoints || o.isLine || o.isSprite || (o.name.startsWith('__') && o !== v.model) || o.userData.dmgFigRoot || o.isSkinnedMesh || o === driven;
      if (skip) { o.visible = false; hidden.push(o); return; }
      if (o.isMesh) {
        const see = (m) => !m || m.visible === false || (m.transparent && m.opacity < 0.35) || m.transmission > 0.5; // glass and see-through stuff
        const swap = (m) => { if (see(m)) { const g = planFor(tint.setRGB(0, 0, 0)); g.userData.hide = true; return g; } return planFor(colourOf(m)); };
        const orig = o.material;
        if (Array.isArray(orig)) { if (orig.every(see)) { o.visible = false; hidden.push(o); return; } o.material = orig.map(swap); }
        else { if (see(orig)) { o.visible = false; hidden.push(o); return; } o.material = swap(orig); }
        hooked.push([o, orig]);
      }
    });
    for (const m of plans.values()) if (m.userData.hide) m.visible = false;
    r.toneMapping = THREE.NoToneMapping;
    const oc = r.getClearColor(new THREE.Color()), oa = r.getClearAlpha();
    r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(sc, cam); r.setRenderTarget(null); r.setClearColor(oc, oa);
    sc.background = prev.bg; sc.fog = prev.fog; v.sky.visible = prev.sky; v.groundMesh.visible = prev.g; v.stars.visible = prev.st; r.toneMapping = prev.tm; r.clippingPlanes = prev.clip;
    hidden.forEach((o) => (o.visible = true));
    hooked.forEach(([o, m]) => (o.material = m)); plans.forEach((m) => m.dispose());
    const px = new Uint8Array(S * S * 4); r.readRenderTargetPixels(rt, 0, 0, S, S, px);
    rt.dispose();
    // Trim the empty margin so the plan fills the map.
    let minX = S, minY = S, maxX = -1, maxY = -1;
    for (let y = 0; y < S; y += 2) for (let x = 0; x < S; x += 2) {
      const i = (y * S + x) * 4;
      if (px[i + 3] > 8) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    const c = document.createElement('canvas'); c.width = c.height = S;
    const img = new ImageData(S, S);
    for (let y = 0; y < S; y++) img.data.set(px.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), y * S * 4);
    for (let i = 0; i < img.data.length; i += 4) img.data[i + 3] = img.data[i + 3] > 8 ? 255 : 0;
    // Where the cut passes through something solid (walls, columns: drawn in the dark cut colour). You cannot
    // stand there, so a click on it lands beside it.
    const solid = new Uint8Array(S * S);
    for (let k = 0, i = 0; k < S * S; k++, i += 4) if (img.data[i + 3] && img.data[i] < 30 && img.data[i + 1] < 32 && img.data[i + 2] < 34) solid[k] = 1;
    this.solid = solid;
    // Outlines: darken pixels where the colour (or the edge of the plan) changes, so walls, kerbs and objects read.
    const D = img.data, E = new Uint8Array(S * S);
    const diff = (i, j) => (D[i + 3] !== D[j + 3] ? 255 : Math.abs(D[i] - D[j]) + Math.abs(D[i + 1] - D[j + 1]) + Math.abs(D[i + 2] - D[j + 2]));
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = (y * S + x) * 4; if (!D[i + 3]) continue;
      if (Math.max(diff(i, i + 4), diff(i, i + S * 4)) > 48) E[y * S + x] = 1;
    }
    for (let k = 0; k < S * S; k++) if (E[k]) { const i = k * 4; D[i] *= 0.35; D[i + 1] *= 0.35; D[i + 2] *= 0.35; D[i + 3] = 255; }
    c.getContext('2d').putImageData(img, 0, 0);
    this.img = c;
    if (maxX > minX) {
      // pixel rows were flipped: image y = S-1-y
      const m = 16, ix0 = Math.max(0, minX - m), ix1 = Math.min(S, maxX + m), iy0 = Math.max(0, S - 1 - maxY - m), iy1 = Math.min(S, S - minY + m);
      const side = Math.max(ix1 - ix0, iy1 - iy0);
      const cxp = (ix0 + ix1) / 2, cyp = (iy0 + iy1) / 2;
      this.rect = { x0: rect.x0 + ((cxp - side / 2) / S) * size, z0: rect.z0 + ((cyp - side / 2) / S) * size, w: (side / S) * size, d: (side / S) * size };
      this.src = { x: cxp - side / 2, y: cyp - side / 2, s: side, S, full: rect };
    } else { this.rect = rect; this.src = { x: 0, y: 0, s: S, S, full: rect }; }
    v.lightsDirty = true;
    v.requestRender();
  }

  // Visible window: up to 32 m around the viewer, clamped to the plan.
  win() {
    const R = this.rect, p = this.walk.active ? this.walk.pos : this.v.controls.target;
    const s = Math.min(Math.max(R.w, R.d), this.zoom);
    // Centred on the viewer; kept on the plan where it fits, else the plan is centred in it.
    const fit = (c, a0, len) => (len >= s ? THREE.MathUtils.clamp(c - s / 2, a0, a0 + len - s) : a0 + len / 2 - s / 2);
    const x = fit(p.x, R.x0, R.w), z = fit(p.z, R.z0, R.d);
    return { x, z, s };
  }

  draw() {
    const c = this.canvas, x = this.ctx, W = c.width, H = c.height;
    // Moved to another storey? (Looked at a few times a second, while walking and while the camera moves.)
    const tnow = performance.now();
    if (tnow - this.checked > 300) this.checkLevel();
    x.clearRect(0, 0, W, H);
    if (!this.rect || !this.img) return;
    // Zoom out while moving: 32 m across standing still, wider walking, wider still running or driving (times the
    // zoom set with the wheel).
    const car = this.walk.drive?.car, sp = !this.walk.active ? 0 : car ? Math.abs(car.speed || 0) : (this.walk.hspeed || 0);
    const want = (32 + Math.min(sp, 12) * 4) * (this.zf || 1);
    const now = performance.now(), dt = Math.min(0.1, (now - (this.t || now)) / 1000); this.t = now;
    this.zoom += (want - this.zoom) * (1 - Math.exp(-dt * (want > this.zoom ? 2.5 : 1.2)));
    const cam = this.v.camera, p = this.walk.active ? this.walk.pos : cam.position;
    // The cone shows where the camera is really looking (not where the avatar faces: behind an avatar the two
    // can differ). Looking straight down, the top of the screen is "forward".
    const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    if (Math.hypot(dir.x, dir.z) < 0.12) { dir.set(0, 1, 0).applyQuaternion(cam.quaternion); }
    const yaw = Math.atan2(-dir.x, -dir.z);
    // The plan's turn on screen: north up (Site north), or the way you look up, turning about you.
    const n = THREE.MathUtils.degToRad(this.v.S.sun.north || 0), nAng = Math.atan2(-Math.sin(n), Math.cos(n));
    const ang = this.headingUp ? yaw : -nAng;
    let w = this.win();
    if (ang) { const c = this.walk.active ? this.walk.pos : this.v.controls.target; w = { x: c.x - w.s / 2, z: c.z - w.s / 2, s: w.s }; } // turned: kept centred on you
    // Panned away (right-drag): moved by that much, until you move on.
    if (this.panFrom && !this.panning && this.centre().distanceToSquared(this.panFrom) > 0.01) { this.pan.set(0, 0); this.panFrom = null; }
    if (this.pan.x || this.pan.y) w = { x: w.x + this.pan.x, z: w.z + this.pan.y, s: w.s };
    this.lastWin = w; this.lastAng = ang;
    const F = this.src.full, S = this.src.S;
    x.save(); x.translate(W / 2, H / 2); x.rotate(ang); x.translate(-W / 2, -H / 2);
    // Map world window → source pixels in the full baked image (wider when turned, so the corners are filled).
    const e = ang ? 0.21 : 0;
    const sx = ((w.x - w.s * e - F.x0) / F.w) * S, sy = ((w.z - w.s * e - F.z0) / F.d) * S, ss = ((w.s * (1 + 2 * e)) / F.w) * S;
    x.drawImage(this.img, sx, sy, ss, ss, -W * e, -H * e, W * (1 + 2 * e), H * (1 + 2 * e));
    const px = ((p.x - w.x) / w.s) * W, py = ((p.z - w.z) / w.s) * H;
    // Orbit mode: the point you orbit around, with a line to the camera.
    if (!this.walk.active) {
      const t = this.v.controls.target, tx = ((t.x - w.x) / w.s) * W, ty = ((t.z - w.z) / w.s) * H;
      x.strokeStyle = 'rgba(10,155,234,0.6)'; x.lineWidth = 2; x.setLineDash([6, 6]);
      x.beginPath(); x.moveTo(px, py); x.lineTo(tx, ty); x.stroke(); x.setLineDash([]);
      x.fillStyle = '#ffb400'; x.beginPath(); x.arc(tx, ty, 5, 0, Math.PI * 2); x.fill();
    }
    x.save(); x.translate(px, py); x.rotate(-yaw);
    const fov = Math.min(1.35, Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.aspect)); // half the horizontal angle of view
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 60); g.addColorStop(0, 'rgba(10,155,234,0.7)'); g.addColorStop(1, 'rgba(10,155,234,0)');
    x.fillStyle = g;
    x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 60, -Math.PI / 2 - fov, -Math.PI / 2 + fov); x.closePath(); x.fill();
    x.fillStyle = '#0a9bea'; x.strokeStyle = '#0f1317'; x.lineWidth = 3;
    x.beginPath(); x.arc(0, 0, 7, 0, Math.PI * 2); x.fill(); x.stroke();
    x.restore();
    x.restore(); // the plan's turn
    // North mark (follows the Site north setting and the plan's turn): a blue arrow; a ring round it while the plan
    // turns with you. Clicking it switches between the two.
    const ax = W - 30, ay = 30;
    x.save(); x.translate(ax, ay);
    x.fillStyle = 'rgba(20,24,27,0.75)'; x.beginPath(); x.arc(0, 0, 20, 0, Math.PI * 2); x.fill();
    if (this.headingUp) { x.strokeStyle = 'rgba(10,155,234,0.9)'; x.lineWidth = 2.5; x.beginPath(); x.arc(0, 0, 21, 0, Math.PI * 2); x.stroke(); }
    x.rotate(nAng + ang);
    x.fillStyle = '#0a9bea'; x.beginPath(); x.moveTo(0, -15); x.lineTo(6, 2); x.lineTo(0, -2); x.lineTo(-6, 2); x.closePath(); x.fill();
    x.fillStyle = '#e6eaee'; x.font = '600 13px IBM Plex Mono, monospace'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('N', 0, 11);
    x.restore(); x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    // Which level is shown (only when the model has more than one).
    if (this.name) {
      x.font = '600 20px system-ui, sans-serif';
      const tw = x.measureText(this.name).width;
      x.fillStyle = 'rgba(20,24,27,0.72)'; x.beginPath(); x.roundRect(10, H - 44, tw + 24, 34, 17); x.fill();
      x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(this.name, 22, H - 26); x.textBaseline = 'alphabetic';
    }
  }

  // A place to stand at (X, Z) on the level shown: the floor under the plan's cut, moved off any wall or column
  // the click landed on.
  spot(X, Z) {
    const v = this.v, F = this.src.full, S = this.src.S, sol = this.solid;
    if (sol) {
      const toPx = (x, z) => [Math.round(((x - F.x0) / F.w) * S), Math.round(((z - F.z0) / F.d) * S)];
      const blocked = (x, z) => { const [a, b] = toPx(x, z); return a >= 0 && b >= 0 && a < S && b < S && sol[b * S + a] === 1; };
      // Room for a person: the point and a ring 0.3 m around it are clear.
      const clear = (x, z) => { if (blocked(x, z)) return false; for (let k = 0; k < 8; k++) if (blocked(x + Math.cos(k * 0.785) * 0.3, z + Math.sin(k * 0.785) * 0.3)) return false; return true; };
      if (!clear(X, Z)) {
        search: for (let r = 0.15; r <= 1.5; r += 0.15) for (let k = 0; k < 16; k++) {
          const x = X + Math.cos(k * 0.3927) * r, z = Z + Math.sin(k * 0.3927) * r;
          if (clear(x, z)) { X = x; Z = z; break search; }
        }
      }
    }
    const from = this.cutY - 0.03, DOWNV = new THREE.Vector3(0, -1, 0);
    let h = v.rayHit(new THREE.Vector3(X, from, Z), DOWNV, from - this.level + 3.5);
    if (!h) h = v.rayHit(new THREE.Vector3(X, (v.bounds?.max.y ?? from) + 1, Z), DOWNV, 500); // nothing on this level there: whatever is below the sky
    return { X, Z, y: h ? h.point.y : Math.min(this.level, v.bounds?.min.y ?? this.level) };
  }

  // A click on the map takes you there at once: the walker in walk mode, the camera otherwise (at eye height,
  // looking the way it was looking).
  jump(e) {
    if (!this.rect) return;
    const v = this.v, walk = this.walk;
    // The canvas point turned back by the plan's turn, then to the ground.
    const W = this.canvas.width, H = this.canvas.height, w = this.lastWin || this.win(), a = -(this.lastAng || 0);
    let [cx, cy] = this.canvasAt(e); cx -= W / 2; cy -= H / 2;
    const ux = cx * Math.cos(a) - cy * Math.sin(a) + W / 2, uy = cx * Math.sin(a) + cy * Math.cos(a) + H / 2;
    const s = this.spot(w.x + (ux / W) * w.s, w.z + (uy / H) * w.s);
    if (walk.active) {
      walk.pos.set(s.X, s.y + 0.02, s.Z); walk.vel?.set(0, 0, 0); walk.vy = 0; walk.grounded = true; walk.dirty = true; walk.snapCam = true;
      v.requestRender(); this.checkLevel(); this.draw();
      return;
    }
    const dir = new THREE.Vector3(); v.camera.getWorldDirection(dir);
    if (Math.hypot(dir.x, dir.z) < 0.12) dir.set(0, 1, 0).applyQuaternion(v.camera.quaternion);
    dir.y = 0; dir.normalize();
    const pos = new THREE.Vector3(s.X, s.y + 1.6, s.Z);
    v.flyTo({ pos: pos.toArray(), target: pos.clone().addScaledVector(dir, 3).toArray() }, 0);
    this.checkLevel(); this.draw();
  }
}

// Keyframed camera tour with centripetal Catmull-Rom paths and eased timing.
// The parts of a scene's light that a viewpoint remembers. All of them are plain numbers, so a path can
// walk between two of them: the hour of the day, how high and where the sun sits, how hard it burns, and how
// much haze and cloud stand between it and the camera. Which HDRI or sky mode is in use is deliberately not
// here - that is a switch, not a dial, and crossfading it would only make a mess halfway between two keys.
const SKY_PARTS = {
  sun: ['day', 'hour', 'lat', 'north', 'intensity', 'cloud', 'temp', 'az', 'el'],
  sky: ['turbidity', 'rayleigh', 'mie', 'clouds', 'cloudShift'],
};
const grabSky = (S) => {
  const o = {};
  for (const grp in SKY_PARTS) { o[grp] = {}; for (const k of SKY_PARTS[grp]) o[grp][k] = S[grp][k]; }
  return o;
};
// Straight through the numbers, including the hour: a key at 08:00 followed by one at 18:00 runs the day
// forwards over that leg. Going the short way round midnight would need a rule nobody asked for, so a path
// that reads 23:00 then 01:00 rewinds through the afternoon rather than stepping over midnight.
const lerpSky = (a, b, e) => {
  if (!a || !b) return null;
  const o = {};
  for (const grp in SKY_PARTS) {
    o[grp] = {};
    for (const k of SKY_PARTS[grp]) {
      const x = a[grp]?.[k], y = b[grp]?.[k];
      o[grp][k] = typeof x === 'number' && typeof y === 'number' ? x + (y - x) * e : (y ?? x);
    }
  }
  return o;
};

export class Tour extends EventTarget {
  constructor(viewer) {
    super();
    this.v = viewer; this.keys = []; this.playing = false; this.t = 0; this.loop = false;
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
  }
  set(keys) { this.keys = keys.map((k) => ({ dur: 4, hold: 0, ...k })); this.stop(); this.emit(); }
  emit() { this.dispatchEvent(new Event('change')); }
  // A viewpoint is a time of day as much as a place: the same courtyard at nine and at six is two different
  // pictures. Each key therefore carries the sun and sky as they stood when it was taken, and playback walks
  // between them, so a path can run the light from morning to dusk while the camera moves.
  // The sun and sky as they stand right now, for callers building a path from something other than the
  // current view - hotspots, say - that should still carry the light.
  skyNow() { return grabSky(this.v.S); }
  addCurrent() { const vw = this.v.getView(); this.keys.push({ ...vw, sky: grabSky(this.v.S), dur: 4, hold: 0 }); this.emit(); }
  remove(i) { this.keys.splice(i, 1); this.emit(); }
  move(i, d) { const j = i + d; if (j < 0 || j >= this.keys.length) return; [this.keys[i], this.keys[j]] = [this.keys[j], this.keys[i]]; this.emit(); }

  build() {
    const K = this.keys;
    const P = K.map((k) => new THREE.Vector3().fromArray(k.pos)), T = K.map((k) => new THREE.Vector3().fromArray(k.target));
    this.pc = new THREE.CatmullRomCurve3(P, false, 'centripetal'); this.tc = new THREE.CatmullRomCurve3(T, false, 'centripetal');
    // timeline: [hold0] move1 [hold1] move2 ...
    const segs = []; let t = 0;
    const holds = K.some((k) => k.hold > 0);
    for (let i = 0; i < K.length; i++) {
      if (i > 0) { segs.push({ type: 'move', i: i - 1, t0: t, d: K[i].dur }); t += K[i].dur; }
      if (K[i].hold > 0) { segs.push({ type: 'hold', i, t0: t, d: K[i].hold }); t += K[i].hold; }
    }
    this.segs = segs; this.holdsMode = holds;
    const moveT = K.slice(1).reduce((a, k) => a + k.dur, 0);
    this.ramp = holds ? 0 : Math.min(1.6, moveT / 4);
    this.total = t + this.ramp;
  }

  duration() { if (this.keys.length < 2) return 0; this.build(); return this.total; }

  play(fromStart = true) {
    if (this.keys.length < 2) return false;
    this.build();
    if (fromStart || this.t >= this.total) this.t = 0;
    this.playing = true;
    this.v.controls.enabled = false; this.v.freeLook = false;
    this.v.setAnimating('tour', true);
    this.emit();
    return true;
  }
  pause() { this.playing = false; this.v.setAnimating('tour', false); this.v.controls.enabled = true; this.emit(); }
  stop() {
    const was = this.playing;
    this.playing = false; this.t = 0;
    if (was) { this.v.setAnimating('tour', false); this.v.controls.enabled = true; }
    this.dispatchEvent(new Event('end')); this.emit();
  }

  // Walk the light to a view's saved sky over the same moment the camera takes to fly there, so clicking a
  // view changes place and time together instead of gliding one and snapping the other. Anyone who has asked
  // their system for less motion gets it at once, which is what the camera does for them too.
  flySky(sky, dur = 1) {
    if (!sky) return;
    if (this.skyFly) this.skyFly.cancel = true;
    if (this.v.reducedMotion || dur <= 0) { this.applySky(sky); this.skyFly = null; return; }
    const from = grabSky(this.v.S), job = { cancel: false }, t0 = performance.now();
    this.skyFly = job;
    const step = () => {
      if (job.cancel) return;
      const e = Math.min(1, (performance.now() - t0) / (dur * 1000));
      const k = e < 0.5 ? 2 * e * e : 1 - Math.pow(-2 * e + 2, 2) / 2;
      this.applySky(lerpSky(from, sky, k));
      if (e < 1) requestAnimationFrame(step); else this.skyFly = null;
    };
    requestAnimationFrame(step);
  }

  // Put a sampled sky into the scene. Only when something has actually moved: rebuilding the environment is
  // the expensive part of applySun, and it is already held to once every 140 ms inside the viewer.
  applySky(sky) {
    if (!sky) return;
    const S = this.v.S; let changed = false;
    for (const grp in SKY_PARTS) {
      for (const k of SKY_PARTS[grp] || []) {
        if (sky[grp] && sky[grp][k] !== undefined && S[grp][k] !== sky[grp][k]) { S[grp][k] = sky[grp][k]; changed = true; }
      }
    }
    if (changed) this.v.applySun();
  }

  sample(t) {
    // Global ease when there are no holds.
    let s = t;
    if (!this.holdsMode && this.ramp > 0) {
      const a = this.ramp, T = this.total - a, Tp = this.total;
      s = t < a ? (t * t) / (2 * a) : t < Tp - a ? a / 2 + (t - a) : T - ((Tp - t) * (Tp - t)) / (2 * a);
    }
    const n = this.keys.length;
    let u = 0, focal = this.keys[0].focal || 28, hold = -1, sky = null;
    for (const g of this.segs) {
      if (s < g.t0) break;
      const k = Math.min(1, (s - g.t0) / g.d);
      if (g.type === 'hold') { u = g.i / (n - 1); focal = this.keys[g.i].focal || focal; hold = g.i; sky = this.keys[g.i].sky || null; }
      else {
        let e = k; if (this.holdsMode) e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        u = (g.i + e) / (n - 1);
        const f0 = this.keys[g.i].focal || 28, f1 = this.keys[g.i + 1].focal || 28;
        focal = f0 + (f1 - f0) * e; hold = -1;
        // Only move the light when both ends know what it should be. A path saved before viewpoints carried
        // a sky has none, and leaving it alone is what keeps those tours playing exactly as they did.
        sky = lerpSky(this.keys[g.i].sky, this.keys[g.i + 1].sky, e);
      }
    }
    return { pos: this.pc.getPoint(Math.min(1, u)), target: this.tc.getPoint(Math.min(1, u)), focal, hold, sky };
  }

  update(dt) {
    if (!this.playing) return;
    this.t += dt;
    if (this.t >= this.total) {
      if (this.loop && !this.recorder) this.t = 0; else { this.t = this.total; this.apply(this.sample(this.total)); this.stop(); return; }
    }
    const smp = this.sample(this.t);
    this.apply(smp);
    if (smp.hold !== this.lastHold) { this.lastHold = smp.hold; this.dispatchEvent(new CustomEvent('hold', { detail: smp.hold })); }
    this.dispatchEvent(new CustomEvent('progress', { detail: this.t / this.total }));
  }
  apply({ pos, target, focal, sky }) {
    const v = this.v;
    this.applySky(sky);
    v.camera.position.copy(pos); v.controls.target.copy(target); v.camera.lookAt(target);
    v.markMotion();
    if (Math.abs(v.S.cam.focal - focal) > 0.01) { v.S.cam.focal = focal; v.applyFocal(); }
    v.requestRender();
  }

  // Record the tour to WebM/MP4 from the canvas stream.
  async record() {
    const canvas = this.v.renderer.domElement;
    if (!canvas.captureStream || typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record the canvas. Try Chrome, Edge or Firefox.');
    const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) throw new Error('No supported video format for recording in this browser.');
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12e6 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    this.recorder = rec;
    const done = new Promise((res) => { rec.onstop = () => res(new Blob(chunks, { type: mime.split(';')[0] })); });
    // Stream only carries frames that are drawn, so keep rendering every frame while recording.
    this.v.setAnimating('record', true);
    rec.start(250);
    this.play(true);
    await new Promise((res) => this.addEventListener('end', res, { once: true }));
    rec.stop(); this.recorder = null;
    this.v.setAnimating('record', false);
    const blob = await done;
    return { blob, ext: mime.includes('mp4') ? 'mp4' : 'webm' };
  }
}
