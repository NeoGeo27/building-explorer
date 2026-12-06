// 3Dbuildings.ai Explorer — application shell: panels, tools, persistence and file I/O.
import './gpu-claim.js';
import { storeKey, lsGet, lsSet, lsDel, ssGet, ssSet } from './storage.js';
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RectAreaLightHelper } from 'three/addons/helpers/RectAreaLightHelper.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { zipSync } from 'three/addons/libs/fflate.module.js';
import { Viewer, HDRIS, TONEMAPS, defaultSettings, kelvinToColor, solarPosition } from './viewer.js';
import { loadFiles } from './loaders.js';
import { MaterialEditor } from './matedit.js';
import { Hotspots, HS_COLORS, paintHotspot } from './hotspots.js';
import { Walk, Minimap, Tour } from './tour.js';
import { Grass } from './grass.js';
import { Globe } from './globe.js';
import { AutoPBR } from './autopbr.js';
import { SunFX } from './sunfx.js';
import { Measure } from './measure.js';
import { NPCs, TALK, label as figLabel } from './npc.js';
import { Weather } from './effects.js';
import { mergeStatic } from './optimize.js';
import { tagDestructibles , tagPlants } from './damage.js';
import { AVATARS, WINGS_CREDIT } from './avatar.js';
import { STILL } from './people.js';
import { Props, LIBRARY, fetchGLB, addUserAsset, removeUserAsset } from './props.js';
import { GROUPS as HOUSEHOLD_GROUPS } from './household.js';
import { TRAFFIC_GROUPS } from './traffic.js';
import { Quests } from './quests.js';
import { PLANT_GROUPS } from './plants.js';
import { Levels } from './levels.js';
import { Cats } from './cats.js';
import { Birds } from './birds.js';
import { Openings, tagOpenings } from './openings.js';
import { Portals } from './portals.js';
import { h, icon, section, slider, toggle, select, segmented, color, button, row, toast, fmt } from './ui.js';
// The app's name wherever it is shown or written into a saved project. Saved files are read by their
// contents, not this name, so projects written under an earlier name still open.
const APP_NAME = '3Dbuildings.ai Explorer';

const DEF = defaultSettings(); // what each slider's reset button goes back to

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app'), stage = $('#stage'), body = $('#panel-body');
const setBtn = (sel, ic, label) => { const b = $(sel); b.innerHTML = icon(ic) + (label ? `<span>${label}</span>` : ''); return b; };
setBtn('#btn-measure', 'ruler', 'Measure'); setBtn('#btn-walk', 'walk', 'Walk');
{
  const tod = $('#dock-tod');
  if (tod) tod.insertAdjacentHTML('afterbegin', icon('sun'));
  const st = $('#dock-settings');
  if (st) st.innerHTML = icon('gear');
}
setBtn('#btn-shot', 'camera', 'Screenshot'); setBtn('#btn-help', 'help'); setBtn('#btn-panel', 'panel');
setBtn('#hs-prev', 'left'); setBtn('#hs-next', 'right'); setBtn('#tour-play', 'play'); setBtn('#btn-home', 'home'); setBtn('#btn-plan', 'plan'); setBtn('#btn-fs', 'expand');
setBtn('#btn-more', 'more'); setBtn('#btn-help-m', 'help'); setBtn('#btn-panel-m', 'panel'); setBtn('#btn-north', 'up'); setBtn('#btn-ui-m', 'eye'); setBtn('#help-x', 'x');
// Phones: the second half of the Toolbar folds into a short menu behind the More button.
{
  const bar = document.querySelector('.top-actions'), more = $('#btn-more');
  const open = (v) => { bar.classList.toggle('open', v); more.setAttribute('aria-expanded', String(v)); };
  more.addEventListener('click', (e) => { e.stopPropagation(); open(!bar.classList.contains('open')); });
  // Tour strip stays open; other More items still close the menu after a tap.
  $('#tb-more').addEventListener('click', (e) => { if (!e.target.closest?.('#nav-hud')) open(false); });
  addEventListener('pointerdown', (e) => { if (bar.classList.contains('open') && !bar.contains(e.target)) open(false); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && bar.classList.contains('open')) { open(false); more.focus(); } });
  $('#btn-help-m').addEventListener('click', () => $('#btn-help').click());
  $('#btn-panel-m')?.addEventListener('click', () => $('#btn-panel').click());
  $('#help-x').addEventListener('click', () => $('#btn-help').click());
  if (!document.fullscreenEnabled) $('#btn-fs').hidden = true; // iPhones cannot put a page full screen
  // Tour / hotspot controls sit in More on narrow screens; beside the sundial on desktop.
  const nav = $('#nav-hud'), slot = $('#tb-more'), sundial = $('#sundial-hud');
  const narrow = matchMedia('(max-width: 680px)');
  const placeTour = () => {
    if (!nav || !slot || !sundial) return;
    if (narrow.matches) slot.prepend(nav);
    else sundial.append(nav);
  };
  placeTour();
  narrow.addEventListener('change', placeTour);
}
// Touch screens have no pointer to hover with, and small screens have no room for half measures.
const TOUCH = matchMedia('(pointer: coarse)');
$('[data-hs="close"]').innerHTML = icon('x');

// ---------- Loader ----------
const loaderEl = $('#loader');
const globe = new Globe(loaderEl);
const loading = {
  // While the loading screen (or the location picker on it) is up, everything behind it is inert: it cannot be
  // tabbed to or read out.
  behind(on) { for (const el of [$('#panel'), document.querySelector('.app > header'), ...stage.children]) if (el && el !== loaderEl) el.inert = on; },
  show(msg, p) { loaderEl.classList.remove('done'); loaderEl.hidden = false; this.behind(true); setTimeout(() => syncAmbient(), 0); globe.start(); this.set(msg, p); },
  set(msg, p) { if (msg) $('#load-msg').textContent = msg; if (p !== undefined) $('#load-bar').style.width = Math.round(p * 100) + '%'; },
  hide() { this.behind(false); loaderEl.classList.add('done'); setTimeout(() => syncAmbient(), 0); setTimeout(() => { if (loaderEl.classList.contains('done')) loaderEl.hidden = true; }, loaderEl.classList.contains('globe') ? 950 : 550); },
};

let viewer;
try { viewer = new Viewer(stage); }
catch (e) {
  loading.set('This browser could not start WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari with hardware acceleration on.', 0);
  throw e;
}
window.__viewer = viewer;
const S = viewer.S;
// Render quality belongs to this device, not to a model: a phone or integrated graphics starts lighter, and a
// choice made in Scene › System is remembered here. Saved projects do not carry it from one device to another.
const deviceQuality = (() => {
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
  viewer.isPhone = phone;
  let chosen = lsGet(storeKey('quality'));
  if (['high', 'balanced', 'performance'].includes(chosen)) return () => chosen;
  let gpu = ''; try { const gl = viewer.renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); gpu = x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : ''; } catch (e) { /* unknown */ }
  const weakGpu = /Intel|UHD|Iris|Radeon\(TM\)\s*Graphics|Radeon Graphics|Vega \d|Mali|Adreno|PowerVR|SwiftShader|llvmpipe/i.test(gpu) && !/NVIDIA|GeForce|RTX|Radeon\s*(RX|Pro)|Apple M\d/i.test(gpu);
  const smallCpu = (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency || 8) <= 4;
  // Phones default to Fast; High/Balanced remain choosable in System. On phones, High still drops heavy
  // passes while the camera moves (see viewer loop) so orbiting stays usable.
  const q = phone ? 'performance' : weakGpu || smallCpu ? 'balanced' : 'high';
  return () => deviceQuality.next || q; // next: a step down taken this visit
})();
const userChoseQuality = () => !!lsGet(storeKey('quality'));
S.cam.quality = deviceQuality();
if (viewer.isPhone) {
  viewer.autoScale = false; // keep navigation resolution at 100% unless the user resets after a manual change
  if (viewer.dyn) { viewer.dyn.scale = 1; viewer.dyn.slow = 0; }
}

// Cold-start lite still stack (older Claude/Vercel feel): GTAO + bloom + SMAA, fast glass, capped shadows.
// Same project JSON can request more; we strip the heavy runtime cost until the user opts back in.
// Does not override the user's Render quality choice (Fast / Balanced / High).
function applyLiteStillStack() {
  viewer.liteStill = true;
  S.cam.glass = 'fast';
  S.fx.ssr = false;
  S.fx.bleed = false;
  S.fx.shafts = false;
  S.fx.dof = false;
  S.fx.refine = false;
  if ((S.sun.shadowRes || 0) > 4096) S.sun.shadowRes = 4096;
  if (!S.cam.lightBudget) S.cam.lightBudget = 8; // 0 = shade every fitting
  S.sun.penumbra = 0; // no PCSS contact-hardening
  if (viewer.isPhone) {
    S.fx.birds = false;
    S.fx.birdCount = 0;
    S.fx.grass = false;
    S.scene.portals = false;
    S.scene.autoPBR = false;
  }
}
function leaveLiteStill() {
  if (!viewer.liteStill || viewer.isPhone) return;
  viewer.liteStill = false;
}
applyLiteStillStack();

// Still slow after the start (frames take too long for several seconds): one step lighter, once per step.
viewer.addEventListener('slow', () => {
  if (userChoseQuality()) return;
  const next = { high: 'balanced', balanced: 'performance' }[S.cam.quality]; if (!next) return;
  deviceQuality.next = next; S.cam.quality = next; viewer.applyQuality();
  toast(`Switched to ${next === 'balanced' ? 'Balanced' : 'Fast'} render quality to keep the view smooth. You can change it in Scene › System.`);
});

// ---------- Downloads ----------
async function saveFile(filename, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 8000); return true;
}
const slug = (s) => (s || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'model';

// ---------- Persistence (per viewer, per model) ----------
const store = {
  get(k) { try { const raw = lsGet(k); return raw === null ? null : JSON.parse(raw); } catch (e) { return null; } },
  set(k, v) { return lsSet(k, JSON.stringify(v)); },
  del(k) { lsDel(k); },
};
let modelKey = null;
let persistTimer;
function persistNow() {
  clearTimeout(persistTimer); persistTimer = null;
  if (!modelKey) return;
  const ok = store.set(modelKey, { v: 1, S, hotspots: hotspots.toJSON(), tour: tour.keys, view: viewer.getView(), mats: matEd.serialize(), splits: matEd.splitRecords(), quests: quests.toJSON(), dmg: walk.damage.marks, objs: props.toJSON(), sceneObjs: sceneObjs || undefined });
  // Browser storage is about 5 MB; pictures are what usually fill it.
  if (ok) { lastSaved = Date.now(); syncSaveBtn(); }
  if (!ok && !persistNow.warned && hotspots.list.some((h) => h.images?.length)) { persistNow.warned = true; toast('Too many hotspot pictures to remember in this browser. Save the project from Scene to keep them.', 'error'); }
  return ok;
}
// Save (the rail): writes the scene at once and says so. The same is also kept a moment after every change; the
// button shows when that last happened.
let lastSaved = 0;
function syncSaveBtn() {
  const b = document.getElementById('btn-save'); if (!b) return;
  b.title = lastSaved ? `Save scene (Ctrl+S). Saved at ${new Date(lastSaved).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Save scene (Ctrl+S)';
}
function saveScene() {
  if (!modelKey) { toast('Open a model first.'); return; }
  const ok = persistNow();
  const b = $('#btn-save');
  if (ok) {
    b.classList.add('is-saved'); clearTimeout(saveScene.t); saveScene.t = setTimeout(() => b.classList.remove('is-saved'), 1600);
    toast('Scene saved. Light, weather, materials, hotspots and tour open as they are now next time, in this browser. To give the setup to someone else, use Scene › Project › Export project.');
  } else toast('This browser has no room left to save the scene, usually because of hotspot pictures. Use Scene › Project › Export project to keep it as a file.', 'error');
}
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveScene(); } });
addEventListener('pagehide', () => { if (persistTimer) persistNow(); });
function persistSoon() {
  clearTimeout(persistTimer);
  if (!modelKey) return;
  persistTimer = setTimeout(persistNow, 700);
}
function mergeDeep(dst, src) {
  if (!src || typeof src !== 'object') return dst;
  for (const k of Object.keys(dst)) {
    if (!(k in src)) continue;
    if (dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) mergeDeep(dst[k], src[k]);
    else if (typeof src[k] === typeof dst[k]) dst[k] = src[k];
  }
  // Plain settings that have no default listed (added since) are kept too, so a saved scene comes back whole.
  for (const k of Object.keys(src)) if (!(k in dst) && ['number', 'string', 'boolean'].includes(typeof src[k])) dst[k] = src[k];
  return dst;
}
function applySettings(saved) {
  const def = defaultSettings();
  mergeDeep(def, saved);
  for (const k of Object.keys(def)) { if (typeof def[k] === 'object') Object.assign(S[k], def[k]); else S[k] = def[k]; }
  S.cam.quality = deviceQuality(); // this device's quality, whatever the model was saved with
  applyLiteStillStack(); // cold-start lite stack even if a saved project asked for refractive / SSR / all lights
  viewer.applyAll(); viewer.applySection(); viewer.applyInteriorLights(); viewer.applyFog();
  weather.set(S.scene.weather, S.scene.dust);
  syncHud();
  minimap.invalidate(); minimap.setPinned(!!S.cam.plan);
  hotspots.flyOnClick = S.cam.hsFly !== false;
}

// ---------- Modules ----------
const hotspots = new Hotspots(viewer, $('#hs-layer'), $('#hs-card')); window.__hotspots = hotspots;
const walk = new Walk(viewer, { joystick: true });
walk.crosshair = $('#walk-hud .crosshair');
walk.addEventListener('notice', (e) => toast(e.detail));
// ---------- NPCs ----------
const npcs = new NPCs(viewer, walk.damage, walk.people); window.__npcs = npcs;
npcs.addEventListener('change', () => { persistSoon(); if (activeTab === 'tour') refresh(); });
const questBox = $('#quest');
let questRec = null;
function openQuest(hit) {
  questRec = hit.rec;
  const q = quests.forNpc(hit.rec), st = q ? quests.status(q) : 'available';
  $('#quest-name').textContent = hit.rec.name || 'Stranger';
  $('#quest-title').textContent = q ? q.title : 'A small favour';
  // What they say depends on where the job has got to: the asking, the waiting, or the thanks.
  const say = !q ? 'Could you help me with something?'
    : st === 'done' ? q.done
    : st === 'ready' ? `${q.done}\n\nThat is that, then. Much obliged.`
    : st === 'active' ? `${q.brief}\n\nCome back when it is done.`
    : q.brief;
  $('#quest-text').replaceChildren(...String(say).split(/\n\s*\n/).map((t) => h('p', { text: t.trim() })));
  // One button, and it says the one thing that can be done now.
  const acc = $('#quest-accept');
  acc.hidden = st === 'active' || st === 'done';
  acc.querySelector('span')?.remove();
  acc.textContent = st === 'ready' ? 'Hand it in' : 'Take it on';
  $('#quest-state').hidden = st !== 'active';
  if (st === 'active' && q) {
    const left = q.objectives.map((o, i) => `${Math.min(quests.state.get(q.id).counts[i], o.need)}/${o.need}`).join('  \u00b7  ');
    $('#quest-state').textContent = `In hand \u2014 ${left}`;
  }
  walk.keys = {}; // stop walking while you read
  if (!questBox.open) questBox.show();
  $(acc.hidden ? '#quest-close' : '#quest-accept').focus();
}
function closeQuest() { if (questBox.open) questBox.close(); questRec = null; }
$('#quest-accept').addEventListener('click', () => {
  if (questRec) {
    const q = quests.forNpc(questRec);
    if (q && quests.status(q) === 'ready') { quests.handIn(q); npcs.finish(questRec); }
    else if (q) { quests.accept(q); npcs.accept(questRec); }
    else npcs.accept(questRec);
  }
  closeQuest();
});
$('#quest-close').addEventListener('click', closeQuest);
$('#quest-x').addEventListener('click', closeQuest);
questBox.addEventListener('cancel', (e) => { e.preventDefault(); closeQuest(); });
// ---------- Laser measurer (walk mode) ----------
// While measuring in walk mode the avatar holds a laser distance meter and a red beam runs from it to the point
// the measuring marker is on (or straight ahead when the pointer is off the model), ending in a bright red dot.
const laser = (() => {
  const add = (m) => { m.userData.noAO = true; m.raycast = () => {}; m.frustumCulled = false; m.visible = false; m.renderOrder = 15; viewer.scene.add(m); return m; };
  const tube = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2); // along +Z
  const beamMat = (c, o, add2) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: add2 ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false, toneMapped: false, fog: false });
  const core = add(new THREE.Mesh(tube, beamMat(0xff1a12, 0.95))), glow = add(new THREE.Mesh(tube, beamMat(0xff1a10, 0.3, true))); // a red core in a faint glow
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,240,235,1)'); gr.addColorStop(0.18, 'rgba(255,60,40,0.95)'); gr.addColorStop(0.5, 'rgba(255,20,10,0.25)'); gr.addColorStop(1, 'rgba(255,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const dot = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false })));
  return {
    show(from, to, onSurface) {
      const len = from.distanceTo(to); if (len < 0.05) { this.hide(); return; }
      for (const [m, r] of [[core, 0.0035], [glow, 0.014]]) { m.position.copy(from); m.lookAt(to); m.scale.set(r, r, len); m.visible = true; }
      dot.visible = onSurface; dot.position.copy(to).lerp(from, Math.min(0.02 / len, 0.5));
      const px = viewer.camera.position.distanceTo(to) * 0.012; dot.scale.setScalar(Math.max(0.03, px));
    },
    hide() { core.visible = glow.visible = dot.visible = false; },
  };
})();

// ---------- Doors and windows ----------
const openings = new Openings(viewer);
// Windows light the rooms they belong to (portals.js); the viewer drives it from its own loop.
viewer.portals = new Portals(viewer, openings);
window.__portals = viewer.portals;
window.__openings = openings;
const OPEN_REACH = 3; // metres: how close you need to be to open one in walk mode
let openSel = null;   // the door or window being set up in Effects › Doors & windows
let doorsPane = false; // that section is open
// Clicking a door in the view picks it for that section, so this has to name the pane the section is actually
// in: left reading 'scene' after it moved, the section could be open and a click would still pick nothing.
const openPaneOpen = () => doorsPane && activeTab === 'effects' && !app.classList.contains('no-panel');
openings.addEventListener('settled', () => minimap.invalidate());
// What the walker can reach: the door or window under a screen point, if it is near enough.
function openingAt(x, y) {
  const hit = viewer.pick(x, y); const rec = hit && openings.of(hit);
  return rec && openings.usable(rec) ? { rec, d: hit.point.distanceTo(walk.drive?.active ? walk.drive.car.p : walk.pos) } : null;
}
// E in walk mode, facing a door within reach (and no vehicle to get into).
walk.use = () => {
  if (!walk.active || walk.drive?.active) return false;
  // What the camera looks at, if within reach; else straight ahead at a few heights (handles, high windows).
  const reach = (h) => { const rec = h && openings.of(h); return rec && openings.usable(rec) && h.point.distanceTo(walk.pos) < OPEN_REACH ? rec : null; };
  const cam = viewer.camera, look = new THREE.Vector3(); cam.getWorldDirection(look);
  let rec = reach(viewer.rayHit(cam.position, look, 12, { skipGlass: false }));
  const dir = new THREE.Vector3(-Math.sin(walk.yaw), 0, -Math.cos(walk.yaw)), up = new THREE.Vector3(0, 1, 0);
  for (const y of [1.1, 1.5, 0.6, 1.9]) for (const a of [0, 0.35, -0.35]) {
    if (rec) break;
    rec = reach(viewer.rayHit(walk.pos.clone().setY(walk.pos.y + y), dir.clone().applyAxisAngle(up, a), 1.9, { skipGlass: false }));
  }
  if (rec) { openings.toggle(rec); return true; }
  return false;
};
walk.addEventListener('interact', (e) => {
  const hit = npcs.at(e.detail.x, e.detail.y);
  if (!hit) {
    const o = openingAt(e.detail.x, e.detail.y);
    if (o) { if (o.d > OPEN_REACH) toast('Walk closer to open it.'); else openings.toggle(o.rec); }
    return;
  }
  const me = walk.drive?.active ? walk.drive.car.p : walk.pos;
  const d = Math.hypot(hit.p.x - me.x, hit.p.z - me.z);
  if (d > TALK) { toast(`Walk closer to talk to ${hit.rec.name || 'them'}.`); return; }
  openQuest(hit);
});
walk.addEventListener('change', () => { if (!walk.active) closeQuest(); });
// In walk mode the pointer is a hand; over an NPC it becomes a pointing hand, to show it can be talked to.
let npcHoverAt = null;
viewer.renderer.domElement.addEventListener('mousemove', (e) => {
  if (!walk.active || walk.locked || npcHoverAt) return;
  const x = e.clientX, y = e.clientY;
  npcHoverAt = requestAnimationFrame(() => {
    npcHoverAt = null; const cv = viewer.renderer.domElement, npc = walk.active && !!npcs.at(x, y);
    cv.classList.toggle('npc-hover', npc);
    cv.classList.toggle('door-hover', walk.active && !npc && !!openingAt(x, y));
  });
});
walk.addEventListener('change', () => { if (!walk.active) viewer.renderer.domElement.classList.remove('npc-hover', 'door-hover', 'grabbing'); });
// Ctrl is crouch in walk mode, and browsers close the tab on Ctrl+W without letting the page stop it.
// Ask before leaving while walking, and in fullscreen lock the keyboard so Ctrl+W reaches the page instead.
addEventListener('beforeunload', (e) => { if (walk.active) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('fullscreenchange', () => {
  const kb = navigator.keyboard;
  if (!kb || !kb.lock) return;
  if (document.fullscreenElement && walk.active) kb.lock().catch(() => {}); else kb.unlock?.();
});
walk.addEventListener('change', () => { const kb = navigator.keyboard; if (kb?.lock && document.fullscreenElement) { if (walk.active) kb.lock().catch(() => {}); else kb.unlock?.(); } });
const minimap = new Minimap(viewer, walk, $('#minimap'), $('#minimap-box')); window.__minimap = minimap;
const tour = new Tour(viewer);
// Ready-made objects (a car for now) to drop into the scene.
const props = new Props(viewer, walk);
walk.props = props; // placed cars can be driven
let placingId = null, lastPointer = null;
let objKind = 'vehicles'; const objGroup = { vehicles: 'all', plants: 'all', household: 'all' }; // what Scene › Objects shows
props.addEventListener('change', () => { persistSoon(); if (activeTab === 'scene') refresh(); if (S.scene.weather === 'snow') weather.applySnow(true); });
props.addEventListener('select', () => { if (activeTab === 'scene') refresh(); });
async function startPlacing(id, item = null) {
  if (mode === 'object' && !item && placingId === id) { setMode('orbit'); return; }
  if (walk.active) walk.exit(); tour.stop(); hotspots.deselect();
  setMode('object'); placingId = id;
  if (activeTab === 'scene') refresh();
  const ok = await props.begin(id, item);
  if (mode !== 'object' || placingId !== id) return;
  if (!ok) { setMode('orbit'); toast('That object could not be loaded.', 'error'); return; }
  if (lastPointer) props.hover(lastPointer.x, lastPointer.y);
}
const measure = new Measure(viewer, $('#m-layer'));
// Dimensions control: while measuring, in the mode badge; otherwise a small chip once there are dimensions.
function syncDims() {
  const n = measure.count, box = $('#dims');
  box.hidden = !n && mode !== 'measure';
  box.classList.toggle('in-badge', mode === 'measure');
  $('#dims-toggle').setAttribute('aria-pressed', String(measure.shown));
  $('#dims-toggle').textContent = `Dimensions · ${n}`; // the label stays put; pressed = shown
  $('#dims-toggle').hidden = !n;
  $('#dims-clear').hidden = !n;
}
measure.addEventListener('change', syncDims);
$('#dims-toggle').addEventListener('click', () => measure.setShown(!measure.shown));
$('#dims-clear').addEventListener('click', () => measure.clear());

const weather = new Weather(viewer); window.__weather = weather;
weather.sound = () => walk.sound;
weather.occluders = () => props.items.filter((i) => i.asset.kind === 'car').map((i) => i.node);
const grass = new Grass(viewer);
function applyPhoneLiteRuntime() {
  if (!viewer.isPhone) return;
  applyLiteStillStack();
  walk.people.setEnabled(false);
  birds.setEnabled(false);
  birds.setCount(0);
  grass.setEnabled(false);
  viewer.autoScale = false;
  if (viewer.dyn) { viewer.dyn.scale = 1; viewer.dyn.slow = 0; }
  viewer.applyQuality();
  viewer.applyFX();
  viewer.applyGlass();
  viewer.portals?.sync?.();
  viewer.requestRender();
}
const levels = new Levels(viewer); window.__levels = levels;
const birds = new Birds(viewer, walk); window.__birds = birds;
birds.setProps(props);
applyPhoneLiteRuntime();
const cats = new Cats(viewer, walk); window.__cats = cats;
cats.setProps(props);
const sunfx = new SunFX(viewer); window.__sunfx = sunfx;
// The avatar and the car being driven flatten the grass they stand on.
viewer.addEventListener('beforeRender', () => {
  if (!walk.active) { grass.setPushers([]); return; }
  const list = [], c = walk.drive?.car;
  if (c) list.push({ x: c.p.x, y: c.p.y, z: c.p.z, r: c.spec?.bike ? 0.7 : Math.max(1.6, c.size.z * 0.5) });
  else list.push({ x: walk.pos.x, y: walk.pos.y, z: walk.pos.z, r: 0.45 });
  grass.setPushers(list);
});
window.__globe = globe; window.__hs = hotspots; window.__tour = tour; window.__walk = walk; window.__props = props; window.__mm = minimap; window.__grass = grass;
const gizmo = new TransformControls(viewer.camera, viewer.renderer.domElement);
gizmo.setSize(0.8);
const gizmoHelper = gizmo.getHelper(); gizmoHelper.userData.noAO = true; gizmoHelper.name = '__gizmo';
viewer.scene.add(gizmoHelper);
let gizmoDragging = false;
gizmo.addEventListener('dragging-changed', (e) => { viewer.controls.enabled = !e.value; gizmoDragging = e.value; if (!e.value) persistSoon(); });
gizmo.addEventListener('change', () => viewer.requestRender());
gizmo.addEventListener('objectChange', () => viewer.shadowsDirty());

// ---------- Tabs ----------
const TABS = [['scene', 'scene', 'Scene'], ['light', 'sun', 'Light'], ['materials', 'material', 'Materials'], ['effects', 'effects', 'Effects'], ['tour', 'route', 'Tour'], ['capture', 'camera', 'Capture']];
let activeTab = 'light';
const tabsEl = $('#tabs');
for (const [id, ic, label] of TABS) {
  const b = h('button', { class: 'tab', role: 'tab', id: 'tab-' + id, title: label, 'aria-label': label, 'aria-selected': String(id === activeTab), focusgroupstart: id === activeTab, html: icon(ic) + `<span>${label}</span>` });
  // The rail opens the inspector on that tool; picking the open tool again folds it away.
  b.addEventListener('click', () => { if (id === activeTab && !app.classList.contains('no-panel')) togglePanel(false); else showTab(id); });
  tabsEl.append(b);
}
// The Shortcuts (help) button sits at the foot of the Tool rail, under a hairline.
// The rail is one Tab stop: arrow keys move along the tools (up and down on a desktop, sideways on a phone, where
// the rail lies flat), Enter or Space opens one. Shortcuts is not a tab, so it stays a stop of its own.
tabsEl.setAttribute('focusgroup', matchMedia('(max-width: 680px)').matches ? 'tablist nomemory' : 'tablist block nomemory');
$('#btn-help').setAttribute('focusgroup', 'none');
{
  const sv = h('button', { class: 'btn icon ghost', id: 'btn-save', type: 'button', focusgroup: 'none', 'aria-label': 'Save scene', html: icon('save') + icon('check', 'ok') });
  sv.addEventListener('click', saveScene);
  tabsEl.append(h('span', { class: 'rail-div', 'aria-hidden': 'true' }), sv, $('#btn-help'));
  syncSaveBtn();
}
// Arrow-key groups (the Tool rail, the Toolbar, segmented controls) use the focusgroup attribute; browsers
// without it get the small polyfill, which also picks up controls added later.
if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) import('./vendor/focusgroup.js').then((m) => m.polyfillBodyAndObserve()).catch(() => {});
function showTab(id, { open = true } = {}) {
  if (activeTab !== id) body.scrollTop = 0;
  activeTab = id;
  tabsEl.querySelectorAll('.tab').forEach((b) => { const on = b.id === 'tab-' + id; b.setAttribute('aria-selected', String(on)); b.toggleAttribute('focusgroupstart', on); });
  if (id !== 'light') gizmo.detach();
  if (id === 'materials' && props.selected) props.select(null); // there a click picks a material
  if (id !== 'materials') setSelection(null);
  else if (viewer.renderMode === 'albedo') viewer.setRenderMode('final');
  if (open && app.classList.contains('no-panel')) togglePanel(true);
  refresh();
}
// The pane is rebuilt after most changes. Keyboard focus is put back on the control at the same place, so a
// keyboard user is not thrown back to the top of the page each time.
const FOCUSABLE = 'button, input, select, textarea, summary';
function refresh() {
  levels.show(null); // the level planes show only while Scene › Floor levels is open
  const top = body.scrollTop;
  const act = document.activeElement, at = act && body.contains(act) ? [...body.querySelectorAll(FOCUSABLE)].indexOf(act) : -1;
  const label = at >= 0 ? (act.getAttribute('aria-label') || act.textContent || act.id.replace(/\d+$/, '')) : '';
  queueMicrotask(() => {
    if (at < 0 || body.contains(document.activeElement)) return;
    const els = [...body.querySelectorAll(FOCUSABLE)].filter((e) => !e.disabled && e.offsetParent !== null);
    const same = els.find((e) => (e.getAttribute('aria-label') || e.textContent || e.id.replace(/\d+$/, '')) === label && label);
    (same || els[Math.min(at, els.length - 1)])?.focus({ preventScroll: true });
  });
  body.innerHTML = '';
  const p = h('div', { class: 'pane', role: 'tabpanel', 'aria-labelledby': 'tab-' + activeTab });
  body.append(p);
  ({ scene: paneScene, light: paneLight, materials: paneMaterials, effects: paneEffects, tour: paneTour, capture: paneCapture })[activeTab](p);
  body.scrollTop = top;
}
body.addEventListener('change', () => persistSoon());
const head = (p, title, sub) => {
  // On phones the Inspector is a sheet over the view; this button puts it away (so does tapping its tool again).
  const x = h('button', { class: 'btn icon sm ghost pane-x', type: 'button', title: 'Close', 'aria-label': `Close ${title}`, html: icon('down') });
  x.addEventListener('click', () => togglePanel(false));
  p.append(h('div', { class: 'pane-head', title: 'Inspector: ' + title }, h('h2', { text: title }), x), sub ? h('p', { class: 'lede', text: sub }) : '');
};

// ---------- Scene pane ----------
function stat(label, value) { return h('div', {}, h('b', { text: value }), h('span', { text: label })); }
const big = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : String(n));
function paneScene(p) {
  const I = viewer.modelInfo || {};
  head(p, 'Scene', 'Model, units, ground, section cut and camera.');
  let s = section(p, 'Model', { note: I.format || '' });
  s.append(h('div', { style: 'font-weight:600' }, I.name || 'No model loaded'));
  s.append(h('div', { class: 'stats' }, stat('Triangles', big(I.tris || 0)), stat('Meshes', big(I.meshes || 0)), stat('Materials', String(I.materials || 0))));
  if (I.size) s.append(h('div', { class: 'dims', text: `W ${I.size.x.toFixed(2)} × D ${I.size.z.toFixed(2)} × H ${I.size.y.toFixed(2)} m` }));
  const r = row(s, 'fill');
  button(r, { label: 'Upload model', ic: 'upload', kind: 'primary', onClick: () => $('#file-model').click() });
  if (viewer.model) {
    const [la, lo, nm] = siteLocation(), set = Number.isFinite(S.site.lat);
    const r2 = row(s, 'fill');
    button(r2, { label: 'Pick location on globe', ic: 'pin', title: 'Choose where the building is on the globe (also sets the sun latitude)', onClick: pickLocation });
    s.append(h('small', { class: 'hint', text: `${set ? 'Location' : 'Location (guessed)'}: ${nm ? nm + ' · ' : ''}${Math.abs(la).toFixed(2)}° ${la >= 0 ? 'N' : 'S'}, ${Math.abs(lo).toFixed(2)}° ${lo >= 0 ? 'E' : 'W'}` }));
  }
  if (viewer.model) {
    const units = [[1, 'Metres'], [0.01, 'Centimetres'], [0.001, 'Millimetres'], [0.3048, 'Feet'], [0.0254, 'Inches']];
    select(s, { label: 'File units', options: units.map(([v, t]) => [String(v), t]), value: String(viewer.unit), onChange: (v) => { viewer.setUnits(+v, viewer.upZ); persistSoon(); refresh(); } });
    toggle(s, { label: 'Z axis points up', hint: 'Turn on for Rhino, Revit and SketchUp exports that lie on their side.', value: viewer.upZ, onChange: (v) => { viewer.setUnits(viewer.unit, v); refresh(); } });
    // Mirror the building: left-right, upside down, front-back.
    const fl = S.scene.flip || (S.scene.flip = [false, false, false]);
    const fr = h('div', { class: 'flip-row' }, h('span', { class: 'flip-label', text: 'Flip' }));
    [['Left ↔ right', 'Mirror the building left to right'], ['Up ↕ down', 'Turn the building upside down'], ['Front ↔ back', 'Mirror the building front to back']].forEach(([t, tip], i) => {
      const c = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(!!fl[i]), title: tip, text: t });
      c.addEventListener('click', () => { fl[i] = !fl[i]; viewer.setUnits(viewer.unit, viewer.upZ, false); hotspots.position(); persistSoon(); refresh(); });
      fr.append(c);
    });
    s.append(fr);
  }
  if (viewer.model) {
    const n = props.items.length;
    s = section(p, 'Objects', { note: n ? `${n} placed` : 'drop in' });
    // The library in three kinds. Vehicles and animals are few and get full cards; household items are many and
    // get a grid of small tiles, filtered by room.
    const KINDS = [['vehicles', 'Vehicles'], ['plants', 'Plants'], ['household', 'Household'], ['animals', 'Animals'], ['yours', 'Yours']];
    const kindOf = (a) => (a.kind === 'user' ? 'yours' : a.kind === 'household' ? 'household' : a.kind === 'plant' ? 'plants'
      : a.kind === 'animal' || a.kind === 'mount' ? 'animals' : 'vehicles');
    if (placingId && mode === 'object') { const a = LIBRARY.find((x) => x.id === placingId); if (a) objKind = kindOf(a); }
    segmented(s, { label: 'Show', options: KINDS, value: objKind, onChange: (v) => { objKind = v; refresh(); } });
    // Vehicles and household are both long enough to need chips; they remember a choice each, so switching
    // between the two tabs does not reset the other's filter.
    // Each tab that needs chips names its own set, the label for them, and where an entry with no group of
    // its own belongs - the vehicles that predate the chips are cars, and anything planted is potted.
    const GRP = { household: [HOUSEHOLD_GROUPS, 'Room', 'all'], vehicles: [TRAFFIC_GROUPS, 'Kind', 'cars'],
      plants: [PLANT_GROUPS, 'Kind', 'potted'] }[objKind];
    const grpVal = objGroup[objKind] || 'all';
    const shown = LIBRARY.filter((a) => kindOf(a) === objKind && (!GRP || grpVal === 'all' || (a.group || GRP[2]) === grpVal));
    if (GRP) {
      const chips = h('div', { class: 'obj-groups', role: 'group', 'aria-label': GRP[1] });
      for (const [g, t] of GRP[0]) {
        const c = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(grpVal === g), text: t });
        c.addEventListener('click', () => { objGroup[objKind] = g; refresh(); });
        chips.append(c);
      }
      s.append(chips);
    }
    if (objKind === 'yours') {
      const ru = row(s, 'fill');
      button(ru, { label: 'Upload a model', ic: 'upload', onClick: () => $('#file-object').click() });
      s.append(h('small', { style: 'color:var(--faint);font-size:11px;margin:-2px 0 8px', text: 'A .glb file joins the library and is placed like any other object. It is kept for this visit only, so it needs uploading again after a reload; anything you have placed goes into a GLB export of the scene.' }));
    }
    const lib = h('div', { class: objKind === 'household' ? 'objgrid' : 'objlib' });
    if (objKind === 'yours' && !shown.length) lib.append(h('div', { class: 'empty', text: 'No models of your own yet.' }));
    for (const a of shown) {
      const on = mode === 'object' && placingId === a.id;
      if (objKind === 'household') {
        const c = h('button', { type: 'button', class: 'obj-tile', 'aria-pressed': String(on), title: on ? 'Stop placing' : `${a.name}: ${a.note}. Click to place.` });
        c.append(h('img', { src: a.thumb, alt: '', loading: 'lazy', decoding: 'async' }), h('span', { text: a.name }));
        c.addEventListener('click', () => startPlacing(a.id));
        lib.append(c);
        continue;
      }
      const c = h('button', { type: 'button', class: 'lib-card', 'aria-pressed': String(on), title: on ? 'Stop placing' : `Place a ${a.name}` });
      // An uploaded model has no picture of its own, so it gets a plain tile.
      const pic = a.user ? h('span', { class: 'ph', html: icon('scene') }) : h('img', { src: a.thumb, alt: '' });
      c.append(pic, h('span', {}, h('b', { text: a.name }), h('small', { text: on ? 'Click in the view to drop it. Click here again to stop.' : `${a.note} · click to place` }), a.restricted && !on ? h('small', { text: a.restricted, style: 'color:var(--cool)' }) : null));
      c.addEventListener('click', () => startPlacing(a.id));
      if (!a.user) { lib.append(c); continue; }
      // The remove button sits beside the card rather than inside it: a button cannot hold another button.
      const del = h('button', { type: 'button', class: 'btn icon sm lib-drop', html: icon('trash'),
        title: `Remove ${a.name} from the library`, 'aria-label': `Remove ${a.name} from the library` });
      del.addEventListener('click', () => {
        if (props.items.some((it) => it.asset.id === a.id)) { toast(`Delete the ${a.name} you have placed first.`, 'error'); return; }
        if (placingId === a.id) { props.cancel(); setMode('orbit'); }
        removeUserAsset(a.id); toast(`${a.name} removed from the library.`); refresh();
      });
      lib.append(h('div', { class: 'lib-row' }, c, del));
    }
    s.append(lib);
    const cur = mode === 'object' && LIBRARY.find((x) => x.id === placingId);
    if (cur && objKind === 'household') s.append(h('small', { class: 'obj-placing', text: `Placing ${cur.name} (${cur.note}). Click in the view to drop it; click its tile again to stop.` }));
    s.append(h('small', { style: 'color:var(--faint);font-size:11px', text: 'Choose one, then click where it should go: it stands on whatever is under the pointer, so a lamp or laptop can go on a table. R or the mouse wheel turns it, Shift+click places another, Esc stops. Click a placed object to select it: drag it to move it, or use its handles: Move (the up arrow or Page Up/Down raises it), Turn, and Size (the centre cube resizes it, the arrows stretch it). The bar at the bottom sets its height, facing, size and proportions exactly. Delete removes it. A kiwi wanders within a few metres of where you put it. A cat walks about, sprints now and then, sits and naps, and runs off if you come too close. The Giant Kiwi can be ridden: walk up to it and press E. In walk mode press E beside a car or the scooter to drive or ride it; with Damage on they can be shot and blown up. Saved with this model and included in GLB exports.' }));
    if (n) {
      const list = h('div', { class: 'list' });
      props.items.forEach((it, i) => {
        const el = h('div', { class: 'item', 'aria-current': String(props.selected === it) });
        el.innerHTML = `<span class="n">${i + 1}</span><span class="t"><b></b><small></small></span><span class="acts"></span>`;
        el.querySelector('b').textContent = it.asset.name;
        el.querySelector('small').textContent = it.car && it.car.state !== 'ok' ? (it.car.state === 'wreck' ? 'Wrecked' : 'Damaged') : `Facing ${(Math.round(THREE.MathUtils.radToDeg(it.yaw)) % 360 + 360) % 360}°`;
        const acts = el.querySelector('.acts'), stop = (f) => (e) => { e.stopPropagation(); f(); };
        acts.append(button(null, { ic: 'turnL', kind: 'sm icon ghost', title: 'Turn left 15°', onClick: stop(() => props.turn(it, Math.PI / 12)) }));
        acts.append(button(null, { ic: 'turnR', kind: 'sm icon ghost', title: 'Turn right 15°', onClick: stop(() => props.turn(it, -Math.PI / 12)) }));
        acts.append(button(null, { ic: 'move', kind: 'sm icon ghost', title: 'Move', onClick: stop(() => startPlacing(it.asset.id, it)) }));
        acts.append(button(null, { ic: 'trash', kind: 'sm icon ghost danger', title: 'Remove', onClick: stop(() => props.remove(it)) }));
        el.addEventListener('click', () => props.select(props.selected === it ? null : it));
        list.append(el);
      });
      s.append(list);
      if (n > 1) button(row(s, 'fill'), { label: 'Remove all objects', ic: 'trash', onClick: () => { props.clear(); toast('All placed objects removed.'); } });
    }
    // Only the ready-made models carry a credit; one you uploaded yourself has none to show.
    const seen = new Set(), cr = shown.filter((a) => a.credit?.title && !seen.has(a.credit.title) && seen.add(a.credit.title)).map((a) => (a.credit.author
      ? `<a href="${a.credit.url}" target="_blank" rel="noopener">“${a.credit.title}”</a> by ${a.credit.author}, <a href="${a.credit.licenseUrl}" target="_blank" rel="noopener">${a.credit.license}</a>`
      : `“${a.credit.title}”`)).join('; ');
    if (cr) s.append(h('small', { style: 'color:var(--faint);font-size:11px', html: `Models: ${cr}.` }));
  }

  // The ground the building sits on and the storeys inside it: both are heights the model is read
  // against, so they are set in one place. Both of these are declared here because the merged section uses
  // them, and a const used above its declaration throws and takes every section below it off the panel.
  const b = viewer.bounds;
  const LV = levels.list;   // where each storey's floor is, for the floor plan
  s = section(p, 'Ground & Floors', { note: LV.length ? `${LV.length} level${LV.length === 1 ? '' : 's'}` : 'automatic levels' });
  select(s, { label: 'Ground Plane', value: S.ground, options: [['auto', 'Automatic'], ['none', 'None'], ['shadow', 'Shadow only'], ['lawn', 'Lawn'], ['pavers', 'Limestone pavers'], ['concrete', 'Concrete']], onChange: (v) => { S.ground = v; viewer.updateGround(); refresh(); } });
  if (viewer.groundMesh.visible) {
    // Up or down to meet the building: models are often not at height 0.
    const vb = viewer.bounds, lo = Math.floor(Math.min(-2, (vb?.min.y ?? 0) - 2)), hi = Math.ceil(Math.max(2, (vb?.max.y ?? 5)));
    const gh = slider(s, { label: 'Plane Height', min: lo, max: hi, step: 0.01, value: +S.groundY || 0, def: 0, fmt: fmt.m, hint: 'Raises or lowers the ground plane to meet the building.', onInput: (v) => { S.groundY = v; viewer.updateGround(); viewer.shadowsDirty(); }, onChange: () => { minimap.invalidate(); persistSoon(); } });
    // Auto belongs to this one slider, so it sits beside its label instead of on a row of its own. ctl-name is
    // an inline flex holding the label and its ?, so appending puts it in line with them.
    const autoY = button(null, { label: 'Auto', kind: 'sm', title: 'Puts the ground at the base of the main building', onClick: () => {
      const cb = viewer.coreBounds || viewer.bounds; if (!cb) return;
      S.groundY = +cb.min.y.toFixed(2); viewer.updateGround(); viewer.shadowsDirty(); minimap.invalidate(); persistSoon(); refresh();
      toast(`Ground set to ${S.groundY.toFixed(2)} m, the base of the building.`);
    } });
    // On the right of the head row, where the dropdown above it also sits: both rows lay their label out to the
    // left and their control hard right, so the button's edge lines up with the select's.
    const head = gh.el.querySelector('.ctl-head');
    head.lastElementChild.append(autoY);
    autoY.style.marginLeft = '8px';
    // Auto already puts this slider back to a sensible height, so the generic reset beside the value is just
    // another thing to read. Hidden rather than removed: the stylesheet closes the gap it leaves behind.
    gh.el.querySelector('.sl-reset').hidden = true;
  }

  // The floor planes are a pointing aid, not a fixture. They come up for the level you click and go when you
  // click it again, close the panel or delete the levels. Hanging them off the panel being open meant they stood
  // in the view the whole time the ground controls above were in use. Which level is picked is kept on `levels`
  // rather than here, because this panel is rebuilt on every change and a local would reset each time.
  const lvDet = s.parentElement;
  const lvShow = (active) => {
    if (active !== undefined) levels.picked = active;
    // A pick can outlive the level it named - one deleted, or the list re-sorted - so it is checked, not trusted.
    const i = levels.picked ?? -1;
    levels.show(i >= 0 && i < LV.length ? LV : null, i);
  };
  const lvDone = () => { levels.sort(); minimap.invalidate(); persistSoon(); refresh(); };
  lvDet.addEventListener('toggle', () => { if (!lvDet.open) lvShow(-1); });
  lvShow();
  s.append(h('div', { class: 'sec-split' }));   // the site ends here, the storeys begin
  s.append(h('p', { class: 'sub-head', text: 'Floor Plan' }));
  const lr = row(s, 'fill');
  button(lr, { label: 'Find floors', ic: 'plan', kind: LV.length ? '' : 'primary', title: 'Looks through the model for floors with room to stand and something overhead', onClick: () => {
    const ys = levels.detect();
    if (!ys.length) { toast('No floors found in this model. Add them by hand with Add level.'); return; }
    const names = Levels.names(ys, Math.max(0, viewer.bounds.min.y));
    LV.length = 0; ys.forEach((y, i) => LV.push({ name: names[i], y, cut: 1.2 }));
    toast(`${ys.length} floor level${ys.length === 1 ? '' : 's'} found. Adjust or rename them below.`);
    lvDone();
  } });
  button(lr, { label: 'Add level', ic: 'plus', title: walk.active ? 'A level at the floor you are standing on' : 'A level at the floor under the point you are looking at', onClick: () => {
    const y = +minimap.floorY().toFixed(2);
    if (LV.some((L) => Math.abs(L.y - y) < 0.3)) { toast('There is already a level at this floor. Move to another floor, or drag its height.'); return; }
    LV.push({ name: `Level ${LV.length + 1}`, y, cut: 1.2 });
    lvDone();
  } });
  s.append(h('small', { class: 'mat-note', text: LV.length
    ? 'The floor plan shows the level you are on, cut above its floor. Blue planes mark the floors; orange is where the selected plan is cut.'
    : 'The floor plan follows the floor under you. For a building with several storeys, mark each floor here and the plan switches level as you or the camera move between them.' }));

  LV.forEach((L, i) => {
    const card = h('div', { class: 'level' });
    const name = h('input', { class: 'field', value: L.name || '', 'aria-label': `Name of level ${i + 1}`, placeholder: `Level ${i + 1}` });
    name.addEventListener('change', () => { L.name = name.value.trim() || `Level ${i + 1}`; minimap.invalidate(); persistSoon(); });
    name.addEventListener('focus', () => lvShow(i));
    // Clicking the card shows this level's planes, and clicking it again puts them away. Touching one of its
    // controls only shows them: nobody reaching for a slider means to turn off the thing they are aiming with.
    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('input, button, select, output')) lvShow(i);
      else lvShow(levels.picked === i ? -1 : i);
    });
    const del = h('button', { class: 'btn icon sm ghost', type: 'button', title: `Remove ${L.name || 'this level'}`, 'aria-label': `Remove ${L.name || 'level ' + (i + 1)}`, html: icon('trash') });
    del.addEventListener('click', () => { lvShow(-1); LV.splice(i, 1); lvDone(); });   // the pick would name another level
    card.append(h('div', { class: 'level-head' }, name, del));
    slider(card, { label: 'Floor height', min: +(b?.min.y ?? 0).toFixed(2), max: +(b?.max.y ?? 10).toFixed(2), step: 0.01, value: L.y, fmt: fmt.m, hint: 'Where this storey\'s floor is. The plan changes to this level when you or the camera are above it.', onInput: (v) => { L.y = v; lvShow(i); }, onChange: () => lvDone() });
    slider(card, { label: 'Plan cut above floor', min: 0.2, max: 3, step: 0.05, value: L.cut ?? 1.2, def: 1.2, fmt: fmt.m, hint: 'The plan shows what lies below this height: 1.2 m cuts through windows and doors, higher takes in tall furniture and the tops of low walls.', onInput: (v) => { L.cut = v; lvShow(i); }, onChange: () => { minimap.invalidate(); persistSoon(); } });
    s.append(card);
  });
  if (LV.length) button(row(s, 'fill'), { label: 'Remove all levels', kind: 'danger', onClick: () => { LV.length = 0; lvShow(-1); lvDone(); } });

  const SX = S.section, axName = { y: 'horizontal', x: 'left to right', z: 'front to back' };
  s = section(p, 'Section cut', { note: SX.on ? axName[SX.axis || 'y'] : 'off' });
  const cutNow = () => { viewer.applySection(); hotspots.position(); persistSoon(); };
  toggle(s, { label: 'Cut the model', hint: 'Slices the building open so you can look inside. Cut parts get a solid face in their own material.', value: SX.on, onChange: (v) => { SX.on = v; cutNow(); refresh(); } });
  if (SX.on) {
    segmented(s, { label: 'Direction', value: SX.axis || 'y', options: [['y', 'Plan'], ['z', 'Front'], ['x', 'Side']], onChange: (v) => {
      SX.axis = v;
      // Start a new direction through the middle of the building.
      if (v !== 'y') { const [lo, hi] = viewer.spanAlong(viewer.sectionDir(v)); if (!(SX[v] > lo && SX[v] < hi)) SX[v] = +((lo + hi) / 2).toFixed(2); }
      cutNow(); refresh();
    } });
    const ax = SX.axis || 'y', key = ax === 'y' ? 'height' : ax;
    const [lo, hi] = viewer.spanAlong(viewer.sectionDir());
    const pos = slider(s, { label: ax === 'y' ? 'Cut height' : 'Cut position', min: +lo.toFixed(2), max: +hi.toFixed(2), step: 0.01, value: THREE.MathUtils.clamp(SX[key], lo, hi), fmt: fmt.m, onInput: (v) => { SX[key] = v; viewer.applySection(); }, onChange: () => { hotspots.position(); persistSoon(); } });
    if (ax !== 'y') {
      // Turning the cut: it swings about the point where it now crosses the middle of the building.
      const ak = ax === 'x' ? 'ax' : 'az';
      slider(s, { label: 'Cut angle', hint: 'Turns the cut about the vertical, for buildings that sit at an angle or to slice along a diagonal. Reset it to square the cut up again.', min: -90, max: 90, step: 1, value: SX[ak] || 0, def: 0, fmt: fmt.deg,
        onInput: (v) => {
          const c = b ? b.getCenter(new THREE.Vector3()) : new THREE.Vector3(), d0 = viewer.sectionDir();
          const pivot = c.clone().addScaledVector(d0, SX[key] - c.dot(d0));
          SX[ak] = v;
          const d1 = viewer.sectionDir(), [l1, h1] = viewer.spanAlong(d1);
          SX[key] = +THREE.MathUtils.clamp(pivot.dot(d1), l1, h1).toFixed(3);
          pos.input.min = l1.toFixed(2); pos.input.max = h1.toFixed(2); pos.set(SX[key]);
          viewer.applySection();
        }, onChange: () => { hotspots.position(); persistSoon(); } });
    }
    toggle(s, { label: 'Keep the other side', hint: 'Shows the part the cut removed and hides the part it kept.', value: !!SX.flip, onChange: (v) => { SX.flip = v; cutNow(); } });
    toggle(s, { label: 'Solid cut faces', hint: 'Closes cut walls, slabs and other solid parts. Thin single-sided surfaces stay open.', value: SX.caps !== false, onChange: (v) => { SX.caps = v; cutNow(); refresh(); } });
    if (SX.caps !== false) toggle(s, { label: 'Hatch cut faces', hint: 'Draws cross-hatch lines on the cut faces, as on a section drawing.', value: SX.hatched === true, onChange: (v) => { SX.hatched = v; cutNow(); } });
  }
  s = section(p, 'Outliner', { open: false, note: 'visibility' });
  segmented(s, { label: 'Show the model', value: OUT_VIEW.mode, options: [['kind', 'By kind'], ['file', 'File structure']],
    hint: 'By kind gathers the parts into walls, glazing, furniture and so on, whatever they are called. File structure shows the groups the modelling software exported \u2014 layers, storeys or whatever the file was organised by.',
    onChange: (v) => { OUT_VIEW.mode = v; refresh(); } });
  if (OUT_VIEW.mode === 'file') outlinerFile(s, viewer, refresh);
  else {
  s.append(h('p', { class: 'lede', text: 'The model\u2019s parts gathered by what they are, so a whole kind can be turned off while you look past it.' }));
  const list = h('div', { class: 'list tree' });
  // The parts worth listing are the leaves: a group we look inside is represented by what is in it, not twice.
  const parts = [];
  const walkTree = (o, d) => {
    for (const c of o.children) {
      if (parts.length > 400) return;
      if (!(c.isMesh || c.isGroup || c.type === 'Object3D' || c.isInstancedMesh)) continue;
      if (!c.isMesh && c.children.length && d < 2) walkTree(c, d + 1); else parts.push(c);
    }
  };
  if (viewer.model) walkTree(viewer.model.children.length === 1 && viewer.model.children[0].isGroup ? viewer.model.children[0] : viewer.model, 0);

  // A part is placed by its own name and the names of the groups it sits in, so a plain "Mesh_12" inside a
  // group called "Roof" still lands under Roof.
  const nameChain = (o) => { const out = []; for (let x = o; x && x !== viewer.model; x = x.parent) if (x.name) out.push(x.name); return out.join(' '); };
  const tally = new Map();
  for (const c of parts) {
    const k = partKind(nameChain(c));
    if (!tally.has(k.id)) tally.set(k.id, { kind: k, items: [] });
    tally.get(k.id).items.push(c);
  }
  const groups = [...tally.values()].sort((a, b) => a.kind.order - b.kind.order);
  const tris = (c) => (c.isMesh && c.geometry ? ((c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count) / 3) | 0 : 0);

  for (const g of groups) {
    const head = h('div', { class: 'item g-head' });
    const kids = h('div', { class: 'g-kids', id: 'og-' + g.kind.id, hidden: !OUT_OPEN.has(g.kind.id) });
    const open = h('button', { type: 'button', class: 'g-open', 'aria-expanded': String(OUT_OPEN.has(g.kind.id)), 'aria-controls': kids.id,
      html: `${icon('right', 'caret')}<span class="t"><b></b><small></small></span>` });
    open.querySelector('b').textContent = g.kind.name;
    open.querySelector('small').textContent = `${g.items.length} ${g.items.length === 1 ? 'part' : 'parts'}`;
    open.addEventListener('click', () => {
      const now = open.getAttribute('aria-expanded') !== 'true';
      open.setAttribute('aria-expanded', String(now)); kids.hidden = !now;
      if (now) OUT_OPEN.add(g.kind.id); else OUT_OPEN.delete(g.kind.id);
    });
    const eye = h('button', { type: 'button', class: 'g-eye', title: `Show or hide ${g.kind.name.toLowerCase()}` });
    // The group's eye follows what is under it: open while any part shows, shut once none do.
    const paintGroup = () => {
      const on = g.items.filter((c) => c.visible).length;
      eye.innerHTML = icon(on ? 'eye' : 'eyeOff', 'eye');
      eye.setAttribute('aria-label', `${on ? 'Hide' : 'Show'} ${g.kind.name.toLowerCase()}`);
      head.classList.toggle('off', !on);
      head.classList.toggle('some', on > 0 && on < g.items.length);
    };
    eye.addEventListener('click', () => {
      const show = !g.items.some((c) => c.visible);
      for (const c of g.items) c.visible = show;
      viewer.shadowsDirty(); viewer.requestRender();
      paintGroup(); for (const f of kids.paint || []) f();
    });
    head.append(open, eye);

    kids.paint = [];
    for (const c of g.items) {
      const it = h('button', { class: 'item' + (c.visible ? '' : ' off'), type: 'button', style: '--d:1' });
      it.innerHTML = `${icon(c.visible ? 'eye' : 'eyeOff', 'eye')}<span class="t"><b></b><small></small></span>`;
      it.querySelector('b').textContent = c.name || (c.isMesh ? 'Mesh' : 'Group');
      it.querySelector('small').textContent = c.isMesh ? `${tris(c)} tris` : `${c.children.length} items`;
      const paint = () => { it.classList.toggle('off', !c.visible); it.querySelector('svg').outerHTML = icon(c.visible ? 'eye' : 'eyeOff', 'eye'); };
      it.addEventListener('click', () => { c.visible = !c.visible; viewer.shadowsDirty(); viewer.requestRender(); paint(); paintGroup(); });
      kids.paint.push(paint);
      kids.append(it);
    }
    paintGroup();
    list.append(head, kids);
  }
  s.append(parts.length ? list : h('div', { class: 'empty', text: 'Nothing to list.' }));
  if (groups.length > 1) {
    const ra = row(s, 'fill');
    button(ra, { label: 'Show everything', kind: 'sm', onClick: () => { for (const c of parts) c.visible = true; viewer.shadowsDirty(); viewer.requestRender(); refresh(); } });
  }

  }

  // How it runs and how it is kept, in one place: the frame rate and what is costing it, then the settings
  // those readings describe, saved and restored.
  s = section(p, 'System', { open: false, note: 'live' });
  segmented(s, { label: 'Render quality', value: S.cam.quality,
    hint: viewer.isPhone
      ? 'Fast is 1× with lighter shadows. Balanced and High use up to 1.5× render size and 4096 soft sun shadows, still on the lighter stack (ambient occlusion, bloom, smooth edges — no puddle mirrors, screen reflections, bounced light, or refine). Heavy passes always drop while you move.'
      : 'How much work goes into each frame. While you move, heavy passes drop and come back when the view settles. Cold start uses the lighter still stack (ambient occlusion, bloom, smooth edges); turn on reflections, bounced light, refractive glass or similar under Effects / Light when you want the full look. This belongs to this device and is remembered here, not saved with the model.',
    options: [['performance', 'Fast'], ['balanced', 'Balanced'], ['high', 'High']],
    onChange: (v) => { S.cam.quality = v; lsSet(storeKey('quality'), v); viewer.applyQuality(); persistSoon(); } });
  select(s, { label: 'Fixture lights shaded', value: String(S.cam.lightBudget || 0), options: [['4', '4 nearest per type'], ['8', '8 nearest per type'], ['16', '16 nearest per type'], ['0', 'All lights']], onChange: (v) => { S.cam.lightBudget = +v; if (+v === 0) leaveLiteStill(); viewer.lightsDirty = true; viewer.requestRender(); persistSoon(); } });
  s.append(h('small', { style: 'color:var(--faint);font-size:11px;margin-top:-6px', text: 'Every shaded light costs time on every pixel. The nearest and brightest fittings are kept as you move.' }));
  const perf = h('div', { class: 'keys', id: 'perf-readout' });
  s.append(perf);
  updatePerf();
  button(row(s), { label: 'Reset render resolution', kind: 'sm', onClick: () => { viewer.dyn.scale = 1; viewer.dyn.slow = 0; viewer.resize(); updatePerf(); toast('Navigation resolution back to 100%.'); } });
  s.append(h('p', { class: 'lede', style: 'margin-top:10px', text: 'Settings, hotspots and tour are kept in this browser for each model. Export them to move a setup to another computer.' }));
  const r2 = row(s, 'fill');
  button(r2, { label: 'Export project', ic: 'save', onClick: exportProject });
  button(r2, { label: 'Import project', ic: 'folder', onClick: () => $('#file-project').click() });
  button(row(s), { label: 'Reset look to defaults', kind: 'danger', onClick: () => { applySettings({}); toast('Lighting and effects reset to defaults.'); refresh(); persistSoon(); } });
}

// ---------- What kind of part is this? ----------
// The Outliner sorts a model's parts into the things a building is made of, going by what they are called.
// A word only counts as a whole word, with digits, spaces and underscores all reading as gaps, so "Exterior_Wall"
// is a wall while "Stair_Flight" is not a light and "Cement" is not a person. Narrower kinds are tested first:
// a "window frame" is an opening, a bare "frame" is structure. Whatever matches nothing lands in "Other".
const words = (...w) => new RegExp(`(^|[^a-z])(${w.join('|')})([^a-z]|$)`, 'i');
const PART_KINDS = [
  { id: 'people', name: 'People', order: 10, re: words('people', 'person', 'persons', 'human', 'humans', 'woman', 'women', 'man', 'men', 'boy', 'girl', 'child', 'children', 'figure', 'figures', 'character', 'crowd', 'mannequin', 'avatar') },
  { id: 'vehicle', name: 'Vehicles', order: 9, re: words('vehicle', 'vehicles', 'car', 'cars', 'truck', 'van', 'lorry', 'bus', 'bike', 'bicycle', 'motorbike', 'scooter', 'trailer', 'caravan', 'boat', 'wheel', 'wheels', 'tyre', 'tire') },
  { id: 'plants', name: 'Plants', order: 8, re: words('plant', 'plants', 'tree', 'trees', 'shrub', 'shrubs', 'bush', 'bushes', 'hedge', 'grass', 'lawn', 'turf', 'flower', 'flowers', 'foliage', 'leaf', 'leaves', 'palm', 'garden', 'planter', 'planting', 'vegetation', 'greenery') },
  { id: 'lights', name: 'Lights', order: 6, re: words('light', 'lights', 'lighting', 'lamp', 'lamps', 'luminaire', 'chandelier', 'downlight', 'pendant', 'sconce', 'spotlight', 'bulb') },
  { id: 'openings', name: 'Windows & doors', order: 4, re: words('window', 'windows', 'glazing', 'glass', 'door', 'doors', 'mullion', 'mullions', 'transom', 'sill', 'shutter', 'shutters', 'louvre', 'louver', 'skylight', 'rooflight') },
  { id: 'roof', name: 'Roof', order: 3, re: words('roof', 'roofs', 'roofing', 'rafter', 'rafters', 'truss', 'trusses', 'gutter', 'gutters', 'eave', 'eaves', 'fascia', 'soffit', 'chimney', 'dormer', 'mansard', 'parapet', 'ridge', 'flashing', 'shingle', 'shingles', 'tile', 'tiles', 'tiling') },
  { id: 'walls', name: 'Walls', order: 2, re: words('wall', 'walls', 'partition', 'partitions', 'cladding', 'facade', 'façade', 'siding', 'masonry', 'brick', 'bricks', 'brickwork', 'blockwork', 'render', 'stucco', 'plaster', 'column', 'columns', 'beam', 'beams', 'post', 'posts', 'frame', 'framing', 'stud', 'studs', 'structure', 'structural') },
  { id: 'floors', name: 'Floors & stairs', order: 5, re: words('floor', 'floors', 'flooring', 'slab', 'slabs', 'deck', 'decking', 'ceiling', 'ceilings', 'stair', 'stairs', 'staircase', 'step', 'steps', 'landing', 'balcony', 'balustrade', 'railing', 'handrail', 'ramp') },
  { id: 'foundation', name: 'Foundation', order: 1, re: words('foundation', 'foundations', 'footing', 'footings', 'pile', 'piles', 'pier', 'piers', 'plinth', 'basement', 'substructure', 'stemwall', 'raft') },
  { id: 'site', name: 'Site & ground', order: 7, re: words('terrain', 'ground', 'site', 'landscape', 'path', 'paths', 'paving', 'pavement', 'road', 'street', 'driveway', 'kerb', 'curb', 'fence', 'fencing', 'gate', 'pool', 'pond', 'water', 'rock', 'rocks', 'soil', 'earth', 'context') },
  { id: 'furniture', name: 'Furniture', order: 6.5, re: words('furniture', 'chair', 'chairs', 'stool', 'table', 'tables', 'sofa', 'couch', 'bed', 'beds', 'desk', 'shelf', 'shelves', 'shelving', 'cabinet', 'cabinets', 'cupboard', 'wardrobe', 'rug', 'carpet', 'sink', 'toilet', 'bath', 'shower', 'kitchen', 'appliance', 'fridge', 'oven') },
];
const OTHER_KIND = { id: 'other', name: 'Other', order: 99 };
const partKind = (name) => PART_KINDS.find((k) => k.re.test(name)) || OTHER_KIND;
// Which groups the person left open, kept while the panel is rebuilt.
const OUT_OPEN = new Set();
const OUT_VIEW = { mode: 'kind', open: new Set(), seeded: false };

// ---------- The Outliner, as the file is organised ----------
// A model carries the shape its modelling software gave it: ArchiCAD layers, Revit categories, IFC storeys,
// or whatever groups the person drawing it made. "By kind" throws that away and sorts by what things are
// called, which is the right answer when the file is a bag of meshes and the wrong one when somebody has
// already organised it. This view shows the file's own tree instead.
//
// Parts merged for drawing speed are put back into the group they came from, as deep as the draw-call budget
// allows (optimize.js), so this is simply the live tree: no second copy of the hierarchy to keep in step.
const outlinerRoot = (viewer) => { let c = viewer.model; while (c && c.children.length === 1 && !c.children[0].isMesh) c = c.children[0]; return c || viewer.model; };

function outlinerTree(viewer) {
  const root = { name: '', kids: new Map(), own: [], n: 0 };
  const content = outlinerRoot(viewer);
  if (!content) return root;
  const node = (path) => {
    let n = root;
    for (const seg of path) { if (!n.kids.has(seg)) n.kids.set(seg, { name: seg, kids: new Map(), own: [], n: 0 }); n = n.kids.get(seg); }
    return n;
  };
  content.traverse((o) => {
    if (!o.isMesh || o.userData.noEdit) return;
    const path = [];
    for (let x = o.parent; x && x !== content; x = x.parent) path.push(x.name || '\u2014');
    node(path.reverse()).own.push(o);
  });
  const count = (n) => { n.n = n.own.length; for (const k of n.kids.values()) n.n += count(k); return n.n; };
  count(root);
  // Exporters wrap a model in a stack of containers that hold nothing but each other - Sketchfab_model, the
  // file name, RootNode - and showing them is three clicks before the first real group. A link in such a
  // chain is replaced by what is inside it.
  const squash = (n) => {
    while (!n.own.length && n.kids.size === 1) { const only = [...n.kids.values()][0]; n.name = only.name; n.kids = only.kids; n.own = only.own; }
    for (const k of n.kids.values()) squash(k);
    return n;
  };
  return squash(root);
}

function outlinerFile(s, viewer, refresh) {
  const root = viewer.model && outlinerTree(viewer);
  if (!root || !root.n) { s.append(h('div', { class: 'empty', text: 'Nothing to list.' })); return; }
  s.append(h('p', { class: 'lede', text: 'The model as the file has it, group by group \u2014 layers, storeys, whatever it was organised by. Parts combined for drawing speed appear as one row inside the group they came from.' }));
  const tris = (c) => (c.geometry ? ((c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count) / 3) | 0 : 0);
  const all = [];
  const gather = (n, out) => { out.push(...n.own); for (const k of n.kids.values()) gather(k, out); return out; };
  const list = h('div', { class: 'list tree' });

  // Rows are built as they are opened: a building can hold thousands of parts, and all of them at once would
  // be slower to lay out than to draw.
  const paint = [];
  const renderNode = (n, key, depth, into) => {
    const kids = h('div', { class: 'g-kids', id: 'of-' + (outlinerFile.n = (outlinerFile.n || 0) + 1), hidden: !OUT_VIEW.open.has(key) });
    const mine = gather(n, []);
    const head = h('div', { class: 'item g-head', style: `--d:${depth}` });
    const open = h('button', { type: 'button', class: 'g-open', 'aria-expanded': String(OUT_VIEW.open.has(key)), 'aria-controls': kids.id,
      html: `${icon('right', 'caret')}<span class="t"><b></b><small></small></span>` });
    open.querySelector('b').textContent = n.name || '(unnamed)';
    open.querySelector('small').textContent = `${n.n} ${n.n === 1 ? 'part' : 'parts'}`;
    let built = false;
    const build = () => {
      if (built) return; built = true;
      let shown = 0;
      for (const [nm, k] of n.kids) { renderNode(k, key + '/' + nm, depth + 1, kids); if (++shown >= 300) break; }
      for (const o of n.own.slice(0, 300)) renderLeaf(o, depth + 1, kids);
      const over = n.kids.size + n.own.length - shown - Math.min(n.own.length, 300);
      if (over > 0) kids.append(h('div', { class: 'empty', style: `--d:${depth + 1}`, text: `and ${over} more` }));
    };
    if (OUT_VIEW.open.has(key)) build();
    open.addEventListener('click', () => {
      const now = open.getAttribute('aria-expanded') !== 'true';
      open.setAttribute('aria-expanded', String(now));
      if (now) { OUT_VIEW.open.add(key); build(); } else OUT_VIEW.open.delete(key);
      kids.hidden = !now;
    });
    const eye = h('button', { type: 'button', class: 'g-eye' });
    const self = () => {
      const on = mine.filter((c) => c.visible).length;
      eye.innerHTML = icon(on ? 'eye' : 'eyeOff', 'eye');
      eye.setAttribute('aria-label', `${on ? 'Hide' : 'Show'} ${n.name || 'this group'}`);
      head.classList.toggle('off', !on);
      head.classList.toggle('some', on > 0 && on < mine.length);
    };
    eye.addEventListener('click', () => {
      const show = !mine.some((c) => c.visible);
      for (const c of mine) c.visible = show;
      viewer.shadowsDirty(); viewer.requestRender();
      for (const f of paint) f();
    });
    paint.push(self); self();
    head.append(open, eye);
    into.append(head, kids);
  };
  const renderLeaf = (o, depth, into) => {
    const it = h('button', { class: 'item' + (o.visible ? '' : ' off'), type: 'button', style: `--d:${depth}` });
    it.innerHTML = `${icon(o.visible ? 'eye' : 'eyeOff', 'eye')}<span class="t"><b></b><small></small></span>`;
    it.querySelector('b').textContent = o.name || 'Mesh';
    const n = o.userData.parts;
    it.querySelector('small').textContent = `${tris(o)} tris${n ? ` \u00b7 ${n} parts combined` : ''}`;
    const self = () => { it.classList.toggle('off', !o.visible); it.querySelector('svg').outerHTML = icon(o.visible ? 'eye' : 'eyeOff', 'eye'); };
    it.addEventListener('click', () => { o.visible = !o.visible; viewer.shadowsDirty(); viewer.requestRender(); for (const f of paint) f(); });
    paint.push(self);
    into.append(it);
  };
  // First time it is opened, the outer wrappers are opened too: a file whose top level is one node called
  // after the drawing is nothing to look at, and the storeys inside it are.
  if (!OUT_VIEW.seeded) {
    OUT_VIEW.seeded = true;
    let n = root, key = '';
    while (n.kids.size && n.kids.size <= 4) {
      for (const [nm] of n.kids) OUT_VIEW.open.add(key ? key + '/' + nm : nm);
      if (n.kids.size > 1) break;
      const [nm, only] = [...n.kids.entries()][0];
      key = key ? key + '/' + nm : nm; n = only;
    }
  }
  for (const [nm, k] of root.kids) renderNode(k, nm, 0, list);
  for (const o of root.own.slice(0, 300)) renderLeaf(o, 0, list);
  s.append(list);
  gather(root, all);
  button(row(s, 'fill'), { label: 'Show everything', kind: 'sm', onClick: () => { for (const c of all) c.visible = true; viewer.shadowsDirty(); viewer.requestRender(); refresh(); } });
}


// ---------- Light pane ----------
function hourForElevation(target, afternoon = true) {
  let lo = 12, hi = afternoon ? 24 : 0;
  const el = (hh) => THREE.MathUtils.radToDeg(solarPosition(S.sun.day, hh, S.sun.lat).el);
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if ((el(mid) > target)) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
const LOOKS = [
  { id: 'morning', name: 'Morning', dot: '#f4d29a', apply: () => ({ env: { mode: 'sky' }, sun: { hour: hourForElevation(16, false), cloud: 0.05 }, scene: { interior: false }, tone: { ev: 0.3 } }) },
  { id: 'midday', name: 'Midday', dot: '#ffffff', apply: () => ({ env: { mode: 'sky' }, sun: { hour: 12.6, cloud: 0 }, scene: { interior: false }, tone: { ev: 0.1 } }) },
  { id: 'afternoon', name: 'Afternoon', dot: '#ffe7bf', apply: () => ({ env: { mode: 'sky' }, sun: { hour: 15.5, cloud: 0 }, scene: { interior: true }, tone: { ev: 0.3 } }) },
  { id: 'golden', name: 'Golden hour', dot: '#f0a24b', apply: () => ({ env: { mode: 'sky' }, sun: { hour: hourForElevation(5), cloud: 0.05 }, scene: { interior: true }, tone: { ev: 0.4 } }) },
  { id: 'blue', name: 'Blue hour', dot: '#5a7fb8', apply: () => ({ env: { mode: 'sky' }, sun: { hour: hourForElevation(-4.5), cloud: 0 }, scene: { interior: true }, tone: { ev: 0.3 } }) },
  { id: 'night', name: 'Night', dot: '#26324a', apply: () => ({ env: { mode: 'sky' }, sun: { hour: Math.min(23.9, hourForElevation(-16)), cloud: 0 }, scene: { interior: true }, tone: { ev: 0.3 } }) },
  { id: 'overcast', name: 'Overcast', dot: '#a9b1b8', apply: () => ({ env: { mode: 'sky' }, sun: { hour: 13, cloud: 0.85 }, scene: { interior: true }, tone: { ev: 0.3 } }) },
  { id: 'studio', name: 'Studio', dot: '#d9d4cb', apply: () => ({ env: { mode: 'studio', bgColor: '#2a2f34' }, scene: { interior: false }, tone: { ev: 0.3 } }) },
];
function applyLook(L) {
  const d = L.apply();
  for (const k in d) Object.assign(S[k], d[k]);
  viewer.applyEnv(); viewer.applyInteriorLights(); viewer.applyFog();
  syncHud(); refresh(); persistSoon();
  toast(`${L.name} lighting`);
}
function sunChanged() { viewer.applySun(); viewer.applyInteriorLights(); syncHud(); }

// Cities: [name, latitude, longitude]. The sun uses the latitude (in solar time); the loading globe flies to both.
const CITIES = [
  ['Auckland', -36.85, 174.76], ['Hamilton', -37.79, 175.28], ['Tauranga', -37.69, 176.17], ['Wellington', -41.29, 174.78], ['Christchurch', -43.53, 172.64], ['Dunedin', -45.87, 170.5], ['Queenstown', -45.03, 168.66],
  ['Sydney', -33.87, 151.21], ['Melbourne', -37.81, 144.96], ['Brisbane', -27.47, 153.03], ['Perth', -31.95, 115.86], ['Adelaide', -34.93, 138.6], ['Hobart', -42.88, 147.33],
  ['Singapore', 1.35, 103.82], ['Kuala Lumpur', 3.14, 101.69], ['Bangkok', 13.76, 100.5], ['Jakarta', -6.21, 106.85], ['Manila', 14.6, 120.98], ['Hong Kong', 22.32, 114.17], ['Taipei', 25.03, 121.56], ['Shanghai', 31.23, 121.47], ['Beijing', 39.9, 116.4], ['Seoul', 37.57, 126.98], ['Tokyo', 35.68, 139.69], ['Osaka', 34.69, 135.5],
  ['Mumbai', 19.08, 72.88], ['Delhi', 28.61, 77.21], ['Dubai', 25.2, 55.27],
  ['London', 51.51, -0.13], ['Paris', 48.86, 2.35], ['Berlin', 52.52, 13.4], ['Madrid', 40.42, -3.7], ['Rome', 41.9, 12.5], ['Amsterdam', 52.37, 4.9], ['Stockholm', 59.33, 18.07], ['Reykjavik', 64.15, -21.94],
  ['New York', 40.71, -74.01], ['Los Angeles', 34.05, -118.24], ['San Francisco', 37.77, -122.42], ['Chicago', 41.88, -87.63], ['Vancouver', 49.28, -123.12], ['Toronto', 43.65, -79.38], ['Mexico City', 19.43, -99.13],
  ['São Paulo', -23.55, -46.63], ['Buenos Aires', -34.6, -58.38], ['Santiago', -33.45, -70.67], ['Johannesburg', -26.2, 28.05], ['Cape Town', -33.92, 18.42], ['Cairo', 30.04, 31.24], ['Nairobi', -1.29, 36.82],
].sort((a, b) => a[0].localeCompare(b[0]));

// Where the building is, for the loading globe: the site set with Sun & sky › City; else a city at the sun's
// latitude, if that was changed from the default; else the city of this computer's time zone (Pacific/Auckland →
// Auckland). Only as a last resort a point from the sun's latitude and the time-zone offset.
const TZ_CITY = { 'Pacific/Chatham': 'Auckland', 'Asia/Kolkata': 'Delhi', 'Asia/Calcutta': 'Delhi', 'Asia/Saigon': 'Bangkok', 'Asia/Ho_Chi_Minh': 'Bangkok', 'Australia/Canberra': 'Sydney', 'Australia/ACT': 'Sydney', 'Australia/Darwin': 'Adelaide', 'America/Sao_Paulo': 'São Paulo', 'America/Argentina/Buenos_Aires': 'Buenos Aires', 'Africa/Johannesburg': 'Johannesburg', 'Europe/Dublin': 'London', 'Asia/Dubai': 'Dubai', 'US/Pacific': 'Los Angeles', 'US/Eastern': 'New York', 'US/Central': 'Chicago', 'America/Denver': 'Chicago', 'America/Phoenix': 'Los Angeles' };
function tzCity() {
  let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* unknown */ }
  const name = TZ_CITY[tz] || tz.split('/').pop().replace(/_/g, ' ');
  return CITIES.find(([n]) => n.toLowerCase() === name.toLowerCase()) || null;
}
// A view high above another, looking down at the same spot: where the building view starts after the globe.
function highAbove(end) {
  const t = new THREE.Vector3().fromArray(end.target), p = new THREE.Vector3().fromArray(end.pos);
  const off = p.clone().sub(t), len = off.length(), dir = off.normalize().add(new THREE.Vector3(0, 2.5, 0)).normalize();
  return { pos: t.clone().addScaledVector(dir, len * 7).toArray(), target: end.target, focal: end.focal };
}
// Scene › Model › Pick location on globe: back to the globe to choose where the building is, then dive in again.
// The choice is saved with the building, and sets the sun's latitude to match.
async function pickLocation() {
  if (!viewer.model) return;
  if (walk.active) walk.exit();
  tour.stop(); closeMenus();
  if (globe.busy) globe.finish(); // an intro still running: let the building take over first
  const [lat, lon] = siteLocation();
  loaderEl.classList.remove('done'); loaderEl.hidden = false; loading.behind(true); syncAmbient();
  const res = await globe.pick(lat, lon, S.site.body || 'earth', CITIES);
  if (!res) { globe.stop(); loading.hide(); return; }
  Object.assign(S.site, { lat: +res.lat.toFixed(4), lon: +res.lon.toFixed(4), name: res.name || '', body: res.body || 'earth' });
  S.sun.lat = +res.lat.toFixed(2); sunChanged(); persistSoon();
  const end = viewer.getView();
  viewer.flyTo(highAbove(end), 0);
  await globe.arrive(res.lat, res.lon, { body: res.body, onHandover: () => { viewer.flyTo(end, 2.4); loading.hide(); } });
  refresh();
  toast(`Location set${res.name ? (res.body && res.body !== 'earth' ? ' on ' : ' near ') + res.name : ''}: ${Math.abs(res.lat).toFixed(2)}° ${res.lat >= 0 ? 'N' : 'S'}, ${Math.abs(res.lon).toFixed(2)}° ${res.lon >= 0 ? 'E' : 'W'}.`);
}
function siteLocation() {
  if (Number.isFinite(S.site?.lat) && Number.isFinite(S.site?.lon)) return [S.site.lat, S.site.lon, S.site.name];
  const sunSet = Math.abs(S.sun.lat - defaultSettings().sun.lat) > 0.01;
  const c = (sunSet && CITIES.find(([, la]) => Math.abs(la - S.sun.lat) < 0.26)) || (!sunSet && tzCity());
  if (c) return [c[1], c[2], c[0]];
  const t = tzCity();
  return [S.sun.lat, t ? t[2] : THREE.MathUtils.euclideanModulo(-new Date().getTimezoneOffset() / 4 + 180, 360) - 180];
}

function paneLight(p) {
  head(p, 'Light', 'Sun position, sky, image-based lighting, exposure and fixtures.');
  const chips = h('div', { class: 'chips' });
  for (const L of LOOKS) { const c = h('button', { class: 'chip', type: 'button', html: `<i style="background:${L.dot}"></i>${L.name}` }); c.addEventListener('click', () => applyLook(L)); chips.append(c); }
  p.append(chips);
  segmented(p, { label: 'Environment', value: S.env.mode, options: [['sky', 'Physical sky'], ['hdri', 'HDRI'], ['studio', 'Studio']], onChange: (v) => { S.env.mode = v; viewer.applyEnv(); viewer.applyFog(); syncHud(); refresh(); persistSoon(); } });

  if (S.env.mode === 'sky') {
    const s = section(p, 'Sun & sky', { note: S.sun.lat >= 0 ? 'northern site' : 'southern site' });
    slider(s, { label: 'Date', min: 1, max: 365, step: 1, value: S.sun.day, def: DEF.sun.day, fmt: fmt.day, onInput: (v) => { S.sun.day = v; sunChanged(); } });
    slider(s, { label: 'Solar time', min: 0, max: 24, step: 0.05, value: S.sun.hour, def: DEF.sun.hour, fmt: fmt.time, onInput: (v) => { S.sun.hour = v; sunChanged(); } });
    const near = CITIES.find(([, la]) => Math.abs(la - S.sun.lat) < 0.26);
    select(s, { label: 'City', value: near ? near[0] : '', options: [['', 'Custom latitude'], ...CITIES.map(([n]) => [n, n])], onChange: (v) => { const c = CITIES.find(([n]) => n === v); if (!c) return; S.sun.lat = c[1]; Object.assign(S.site, { lat: c[1], lon: c[2], name: c[0], body: 'earth' }); sunChanged(); refresh(); persistSoon(); } });
    slider(s, { label: 'Latitude', min: -66, max: 66, step: 0.5, value: S.sun.lat, fmt: fmt.lat, onInput: (v) => { S.sun.lat = v; sunChanged(); }, onChange: () => refresh() });
    slider(s, { label: 'Site north', hint: 'Rotate the model relative to true north.', min: 0, max: 359, step: 1, value: S.sun.north, def: DEF.sun.north, fmt: fmt.deg, onInput: (v) => { S.sun.north = v; sunChanged(); } });
    slider(s, { label: 'Clouds', hint: 'Scattered clouds in the sky. They are baked with the sky, so they cost nothing while you navigate.', min: 0, max: 1, step: 0.01, value: S.sky.clouds, def: DEF.sky.clouds, fmt: fmt.pct, onInput: (v) => { S.sky.clouds = v; sunChanged(); }, onChange: () => refresh() });
    if (S.sky.clouds > 0) slider(s, { label: 'Cloud position', min: 0, max: 1, step: 0.005, value: S.sky.cloudShift, def: DEF.sky.cloudShift, fmt: fmt.pct, onInput: (v) => { S.sky.cloudShift = v; sunChanged(); } });
    slider(s, { label: 'Overcast', hint: 'Grey sky, softer and dimmer sun.', min: 0, max: 1, step: 0.01, value: S.sun.cloud, def: DEF.sun.cloud, fmt: fmt.pct, onInput: (v) => { S.sun.cloud = v; sunChanged(); viewer.applyFog(); } });
    slider(s, { label: 'Haze', min: 1, max: 12, step: 0.1, value: S.sky.turbidity, def: DEF.sky.turbidity, fmt: fmt.n(1), onInput: (v) => { S.sky.turbidity = v; sunChanged(); } });
    slider(s, { label: 'Sky blue', min: 0.2, max: 4, step: 0.05, value: S.sky.rayleigh, def: DEF.sky.rayleigh, fmt: fmt.n(2), onInput: (v) => { S.sky.rayleigh = v; sunChanged(); } });
    slider(s, { label: 'Sun strength', min: 0, max: 2, step: 0.01, value: S.sun.intensity, def: DEF.sun.intensity, fmt: fmt.pct, onInput: (v) => { S.sun.intensity = v; sunChanged(); } });
    slider(s, { label: 'Sky light', min: 0, max: 2.5, step: 0.01, value: S.env.intensity, def: DEF.env.intensity, fmt: fmt.pct, onInput: (v) => { S.env.intensity = v; viewer.scene.environmentIntensity = v; viewer.requestRender(); } });
    slider(s, { label: 'Lights the model', min: 0, max: 1, step: 0.01, value: S.env.light ?? 1, def: DEF.env.light, fmt: fmt.pct,
      hint: 'How much of the sky\u2019s light falls on the model, separately from how much of it is mirrored in it. Turn it down for interiors, where an open sky would be lighting rooms its own walls and roof would have shut out; glass and polished surfaces go on reflecting it either way.',
      onInput: (v) => { S.env.light = v; viewer.applyEnvLight(); }, onChange: () => persistSoon() });
    const tg = toggle(s, { label: 'Sun colour from elevation', value: S.sun.autoColor, onChange: (v) => { S.sun.autoColor = v; sunChanged(); refresh(); } });
    if (!S.sun.autoColor) slider(s, { label: 'Sun colour', min: 1800, max: 9000, step: 50, value: S.sun.temp, def: DEF.sun.temp, fmt: fmt.k, onInput: (v) => { S.sun.temp = v; sunChanged(); } });
    segmented(s, { label: 'Background', value: S.env.bg === 'color' ? 'color' : 'env', options: [['env', 'Sky'], ['color', 'Solid colour']], onChange: (v) => { S.env.bg = v; viewer.applyEnv(); refresh(); } });
    if (S.env.bg === 'color') color(s, { label: 'Background colour', value: S.env.bgColor, onInput: (v) => { S.env.bgColor = v; viewer.scene.background = new THREE.Color(v); viewer.requestRender(); } });
    const rs = section(p, 'Reflected environment', { open: !!S.env.skyReflect, note: S.env.skyReflect ? 'glass and metal' : 'sky only' });
    // Glass belongs with reflections: how a window is drawn and what it shows are one decision.
    segmented(rs, { label: 'Glass', value: S.cam.glass, options: [['fast', 'Fast'], ['refractive', 'Refractive']],
      hint: 'Fast glass tints and reflects. Refractive glass also bends what is behind it and redraws the whole scene through every pane, which roughly halves the frame rate.',
      onChange: (v) => { S.cam.glass = v; if (v === 'refractive') leaveLiteStill(); viewer.applyGlass(); persistSoon(); refresh(); } });
    toggle(rs, { label: 'Reflect an environment map', hint: 'The sun and sky go on lighting the building, but glass and metal reflect the environment image you choose here instead of the bare sky. A physical sky is a smooth gradient, so a window reflecting it reads as flat grey; a photographed environment gives the glazing something to show. Only glass and metal are affected, because their look is reflection and almost nothing else, so what lights the building does not change.', value: !!S.env.skyReflect, onChange: (v) => { S.env.skyReflect = v; viewer.applyEnv(); refresh(); persistSoon(); } });
    if (S.env.skyReflect) {
      const rl = h('div', { class: 'chips' });
      for (const H of HDRIS) { const c = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(S.env.reflectHdri === H.id), text: H.name }); c.addEventListener('click', () => { S.env.reflectHdri = H.id; viewer.loadHDRI(H.id); refresh(); persistSoon(); }); rl.append(c); }
      if (S.env.reflectHdri === 'custom') rl.append(h('button', { class: 'chip', type: 'button', 'aria-pressed': 'true', text: 'Your upload' }));
      rs.append(rl);
      button(row(rs), { label: 'Upload .hdr or .exr', ic: 'upload', onClick: () => $('#file-hdri').click() });
      rs.append(h('small', { style: 'color:var(--faint)', text: 'Bundled maps are CC0 from Poly Haven. Reflected only - the sky still lights the scene and stays in the background.' }));
      slider(rs, { label: 'Rotation', hint: 'Turns the reflected environment, which moves what appears in the glass without touching the sun.', min: 0, max: 360, step: 1, value: S.env.rot, def: DEF.env.rot, fmt: fmt.deg, onInput: (v) => { S.env.rot = v; viewer.applyReflectMap(); } });
      slider(rs, { label: 'Strength', min: 0, max: 3, step: 0.01, value: S.env.reflectIntensity ?? 1, def: DEF.env.reflectIntensity, fmt: fmt.pct, onInput: (v) => { S.env.reflectIntensity = v; viewer.applyReflectMap(); } });
    }
  } else if (S.env.mode === 'hdri') {
    const s = section(p, 'Environment map', { note: '.hdr / .exr' });
    const list = h('div', { class: 'chips' });
    for (const H of HDRIS) { const c = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(S.env.hdri === H.id), text: H.name }); c.addEventListener('click', () => { S.env.hdri = H.id; viewer.loadHDRI(H.id); refresh(); persistSoon(); }); list.append(c); }
    if (S.env.hdri === 'custom') list.append(h('button', { class: 'chip', type: 'button', 'aria-pressed': 'true', text: 'Your upload' }));
    s.append(list);
    button(row(s), { label: 'Upload .hdr or .exr', ic: 'upload', onClick: () => $('#file-hdri').click() });
    s.append(h('small', { style: 'color:var(--faint)', text: 'Bundled maps are CC0 from Poly Haven.' }));
    slider(s, { label: 'Rotation', min: 0, max: 360, step: 1, value: S.env.rot, def: DEF.env.rot, fmt: fmt.deg, onInput: (v) => { S.env.rot = v; viewer.applyHDRIView(); } });
    slider(s, { label: 'Intensity', min: 0, max: 3, step: 0.01, value: S.env.intensity, def: DEF.env.intensity, fmt: fmt.pct, onInput: (v) => { S.env.intensity = v; viewer.scene.environmentIntensity = v; if (viewer.scene.background?.isTexture) viewer.scene.backgroundIntensity = v; viewer.requestRender(); } });
    slider(s, { label: 'Lights the model', min: 0, max: 1, step: 0.01, value: S.env.light ?? 1, def: DEF.env.light, fmt: fmt.pct,
      hint: 'How much of the map\u2019s light falls on the model, separately from how much of it is mirrored in the model. A photographed environment is a picture and a light source at once, and indoors the light is usually the wrong one: an outdoor sky lighting a room its own walls would have shut out. Turn this down and the glazing, metal and polished floors still reflect the place, while the sun and the fittings do the lighting.',
      onInput: (v) => { S.env.light = v; viewer.applyEnvLight(); }, onChange: () => persistSoon() });
    segmented(s, { label: 'Background', value: S.env.bg, options: [['env', 'Sharp'], ['blur', 'Blurred'], ['grounded', 'Ground'], ['color', 'Colour']], onChange: (v) => { S.env.bg = v; viewer.applyHDRIView(); refresh(); } });
    if (S.env.bg === 'blur') slider(s, { label: 'Blur', min: 0, max: 1, step: 0.01, value: S.env.blur, def: DEF.env.blur, fmt: fmt.pct, onInput: (v) => { S.env.blur = v; viewer.scene.backgroundBlurriness = v; viewer.requestRender(); } });
    if (S.env.bg === 'grounded') slider(s, { label: 'Ground size', hint: 'Projects the lower half of the map onto a ground dome.', min: 5, max: 80, step: 1, value: S.env.grounded, def: DEF.env.grounded, fmt: fmt.m, onChange: (v) => { S.env.grounded = v; viewer.applyHDRIView(); } });
    if (S.env.bg === 'color') color(s, { label: 'Background colour', value: S.env.bgColor, onInput: (v) => { S.env.bgColor = v; viewer.scene.background = new THREE.Color(v); viewer.requestRender(); } });
    keyLight(p);
  } else {
    const s = section(p, 'Studio');
    slider(s, { label: 'Environment', min: 0, max: 3, step: 0.01, value: S.env.intensity, def: DEF.env.intensity, fmt: fmt.pct, onInput: (v) => { S.env.intensity = v; viewer.scene.environmentIntensity = v; viewer.requestRender(); } });
    color(s, { label: 'Background', value: S.env.bgColor, onInput: (v) => { S.env.bgColor = v; viewer.scene.background = new THREE.Color(v); viewer.applyFog(); } });
    keyLight(p);
  }

  let s = section(p, 'Shadows');
  toggle(s, { label: 'Sun shadows', value: S.sun.shadows, onChange: (v) => { S.sun.shadows = v; sunChanged(); } });
  const maxT = viewer.renderer.capabilities.maxTextureSize;
  slider(s, { label: 'Softer with distance', hint: 'Shadow edges sharp where they meet what casts them and softer further away, as the sun really gives (100%). Higher exaggerates it, 0% turns it off. On High quality only, as it costs some speed.', min: 0, max: 6, step: 0.05, value: S.sun.penumbra ?? 2, def: 2, fmt: fmt.pct, onInput: (v) => { S.sun.penumbra = v; if (v > 0) leaveLiteStill(); viewer.applyPenumbra(); }, onChange: () => persistSoon() });
  select(s, { label: 'Shadow map', value: String(S.sun.shadowRes), options: [['2048', '2048 px'], ['4096', '4096 px'], ...(maxT >= 8192 ? [['8192', '8192 px']] : [])], onChange: (v) => { S.sun.shadowRes = +v; if (+v > 4096) leaveLiteStill(); viewer.applyQuality(); } });

  s = section(p, 'Exposure');
  select(s, { label: 'Tone mapping', value: S.tone.map, options: Object.keys(TONEMAPS).map((k) => [k, k === 'AgX' ? 'AgX (filmic)' : k]), onChange: (v) => { S.tone.map = v; viewer.applyTone(); } });
  slider(s, { label: 'Exposure', min: -3, max: 3, step: 0.05, value: S.tone.ev, def: DEF.tone.ev, fmt: fmt.ev, onInput: (v) => { S.tone.ev = v; viewer.applyTone(); } });
  toggle(s, { label: 'Auto exposure', hint: 'Opens up at dusk and after dark, and again when you step inside - a room holds a small fraction of the light outside, so an exposure set for the garden leaves it muddy.', value: S.tone.autoEV, onChange: (v) => { S.tone.autoEV = v; viewer.applyTone(); refresh(); } });
  if (S.tone.autoEV) slider(s, { label: 'Indoors', min: 0, max: 2, step: 0.05, value: S.tone.indoorEV, def: DEF.tone.indoorEV, fmt: fmt.ev, onInput: (v) => { S.tone.indoorEV = v; viewer.applyTone(); } });

  {
    const PT = viewer.portals, found = PT?.rects.length || 0;
    s = section(p, 'Daylight indoors', { note: !found ? 'no windows found' : !PT.available ? 'needs Balanced or High quality' : `${PT.litCount} of ${found} lit` });
    toggle(s, { label: 'Light rooms through their windows', hint: 'A sky lights a room from every direction at once, as though its walls were not there. This gives each window the job instead, so the light has a direction and falls away from the glass. Only the nearest one or two are lit, and only while you are indoors - an area light is charged against every surface in view, so they are rationed. They also cast no shadow, so a window reaches a little into the room next door.', value: S.scene.portals !== false, onChange: (v) => { S.scene.portals = v; viewer.portals?.sync(); viewer.applyEnvLight(); refresh(); } });
    if (S.scene.portals !== false) slider(s, { label: 'Strength', min: 0, max: 3, step: 0.05, value: S.scene.portalLight ?? 1, def: DEF.scene.portalLight, fmt: fmt.n(2),
      hint: 'How much light comes in through the windows. It does not touch anything else: how much of the sky a room has handed over to its windows is worked out from the room itself - where it is, and what its windows can reach - so turning this up brightens the room rather than trading one for the other.',
      onInput: (v) => { S.scene.portalLight = v; viewer.portals?.sync(); } });
  }

  s = section(p, 'Light fittings', { note: `${viewer.lights.length}` });
  toggle(s, { label: 'Interior lights', value: S.scene.interior, onChange: (v) => { S.scene.interior = v; viewer.applyInteriorLights(); } });
  slider(s, { label: 'Dimmer', min: 0, max: 3, step: 0.01, value: S.scene.dim, def: DEF.scene.dim, fmt: fmt.pct, onInput: (v) => { S.scene.dim = v; viewer.applyInteriorLights(); } });
  slider(s, { label: 'Reach', min: 0.25, max: 2, step: 0.05, value: S.scene.reach ?? 1, def: 1, fmt: fmt.pct,
    hint: 'How far a fitting throws light before it stops counting. A fitting whose file already sets a range keeps it; one that does not is given a range from how bright it is, so a brighter lamp reaches further, and this slider scales those. Low keeps the light in the room it is in; high lets it carry down a corridor.',
    onInput: (v) => { S.scene.reach = v; viewer.boundLights(); }, onChange: () => persistSoon() });
  select(s, { label: 'Exterior lights', value: S.scene.exterior, options: [['auto', 'After sunset'], ['on', 'Always on'], ['off', 'Off']], onChange: (v) => { S.scene.exterior = v; viewer.applyInteriorLights(); } });
  s.append(h('small', { style: 'color:var(--faint);font-size:11px', text: 'New fittings appear at the centre of the view.' }));
  const add = row(s, 'fill');
  button(add, { label: 'Point', ic: 'plus', kind: 'sm', onClick: () => addLight('point') });
  button(add, { label: 'Spot', ic: 'plus', kind: 'sm', onClick: () => addLight('spot') });
  button(add, { label: 'Panel', ic: 'plus', kind: 'sm', onClick: () => addLight('rect') });
  const list = h('div', { class: 'list' });
  viewer.lights.forEach((l, i) => {
    const it = h('div', { class: 'item', 'aria-current': String(gizmo.object === l) });
    const k = l.userData.kelvin || 2900;
    it.innerHTML = `<span class="sw-img" style="background:#${l.color.getHexString()}"></span><span class="t"><b></b><small></small></span><span class="acts"></span>`;
    it.querySelector('b').textContent = `${l.name || 'Light'} ${i + 1}`;
    it.querySelector('small').textContent = `${l.isSpotLight ? 'Spot' : l.isRectAreaLight ? 'Panel' : 'Point'} · ${l.userData.group || 'Interior'} · ${Math.round(k)} K`;
    const acts = it.querySelector('.acts');
    const on = h('button', { class: 'btn sm icon ghost', type: 'button', title: l.userData.enabled === false ? 'Turn on' : 'Turn off', html: icon(l.userData.enabled === false ? 'eyeOff' : 'eye') });
    on.addEventListener('click', (e) => { e.stopPropagation(); l.userData.enabled = l.userData.enabled === false; viewer.applyInteriorLights(); refresh(); });
    const mv = h('button', { class: 'btn sm icon ghost', type: 'button', title: 'Move and edit', html: icon('move') });
    mv.addEventListener('click', (e) => { e.stopPropagation(); if (gizmo.object === l) gizmo.detach(); else gizmo.attach(l); viewer.requestRender(); refresh(); });
    acts.append(on, mv);
    if (l.userData.custom) { const del = h('button', { class: 'btn sm icon ghost danger', type: 'button', title: 'Delete', html: icon('trash') }); del.addEventListener('click', (e) => { e.stopPropagation(); removeLight(l); }); acts.append(del); }
    it.addEventListener('click', () => { if (gizmo.object === l) gizmo.detach(); else gizmo.attach(l); viewer.requestRender(); refresh(); });
    list.append(it);
  });
  s.append(viewer.lights.length ? list : h('div', { class: 'empty', text: 'No light fittings in this model. Add a point, spot or panel light above.' }));
  const L = gizmo.object;
  if (L && viewer.lights.includes(L)) {
    const e = section(p, 'Selected fitting', { note: 'drag the gizmo in the view' });
    slider(e, { label: 'Colour temperature', min: 1800, max: 8000, step: 50, value: L.userData.kelvin || 2900, def: 2900, fmt: fmt.k, onInput: (v) => { L.userData.kelvin = v; kelvinToColor(v, L.color); viewer.requestRender(); } });
    const unit = L.isRectAreaLight ? 'nits' : 'cd';
    slider(e, { label: `Intensity (${unit})`, min: 0, max: L.isRectAreaLight ? 60 : L.isSpotLight ? 120 : 40, step: 0.1, value: L.userData.baseIntensity ?? L.intensity, fmt: fmt.n(1), onInput: (v) => { L.userData.baseIntensity = v; viewer.applyInteriorLights(); } });
    if (!L.isRectAreaLight) slider(e, { label: 'Range', min: 0, max: 40, step: 0.5, value: L.distance, fmt: (v) => (v ? `${v} m` : 'Unlimited'), onInput: (v) => { L.distance = v; viewer.requestRender(); } });
    if (L.isSpotLight) {
      slider(e, { label: 'Beam angle', min: 10, max: 120, step: 1, value: THREE.MathUtils.radToDeg(L.angle) * 2, fmt: fmt.deg, onInput: (v) => { L.angle = THREE.MathUtils.degToRad(v / 2); viewer.requestRender(); } });
      slider(e, { label: 'Soft edge', min: 0, max: 1, step: 0.01, value: L.penumbra, fmt: fmt.pct, onInput: (v) => { L.penumbra = v; viewer.requestRender(); } });
    }
    if (L.isRectAreaLight) {
      slider(e, { label: 'Width', min: 0.1, max: 4, step: 0.05, value: L.width, fmt: fmt.m, onInput: (v) => { L.width = v; viewer.requestRender(); } });
      slider(e, { label: 'Height', min: 0.1, max: 4, step: 0.05, value: L.height, fmt: fmt.m, onInput: (v) => { L.height = v; viewer.requestRender(); } });
    }
    segmented(e, { label: 'Group', value: L.userData.group || 'Interior', options: [['Interior', 'Interior'], ['Exterior', 'Exterior']], onChange: (v) => { L.userData.group = v; viewer.applyInteriorLights(); refresh(); } });
    segmented(e, { label: 'Gizmo', value: gizmo.mode, options: [['translate', 'Move'], ['rotate', 'Rotate']], onChange: (v) => gizmo.setMode(v) });
    button(row(e), { label: 'Done', onClick: () => { gizmo.detach(); viewer.requestRender(); refresh(); } });
  }
}
function keyLight(p) {
  const s = section(p, 'Key light', { note: 'directional' });
  slider(s, { label: 'Azimuth', min: 0, max: 360, step: 1, value: S.sun.az, def: DEF.sun.az, fmt: fmt.deg, onInput: (v) => { S.sun.az = v; sunChanged(); } });
  slider(s, { label: 'Elevation', min: 2, max: 89, step: 1, value: S.sun.el, def: DEF.sun.el, fmt: fmt.deg, onInput: (v) => { S.sun.el = v; sunChanged(); } });
  slider(s, { label: 'Strength', min: 0, max: 3, step: 0.01, value: S.sun.intensity, def: DEF.sun.intensity, fmt: fmt.pct, onInput: (v) => { S.sun.intensity = v; sunChanged(); } });
  slider(s, { label: 'Colour', min: 1800, max: 9000, step: 50, value: S.sun.temp, def: DEF.sun.temp, fmt: fmt.k, onInput: (v) => { S.sun.temp = v; sunChanged(); } });
}
let lightN = 1;
function addLight(type) {
  const t = viewer.controls.target.clone();
  let l;
  if (type === 'point') { l = new THREE.PointLight(0xffffff, 8, 10, 2); l.position.copy(t).add(new THREE.Vector3(0, 0.6, 0)); l.name = 'Point light'; }
  else if (type === 'spot') { l = new THREE.SpotLight(0xffffff, 40, 12, 0.5, 0.7, 2); l.position.copy(t).add(new THREE.Vector3(0, 1.6, 0)); l.add(l.target); l.target.position.set(0, -1, 0); l.name = 'Spot light'; }
  else { l = new THREE.RectAreaLight(0xffffff, 12, 1.2, 0.5); l.position.copy(t).add(new THREE.Vector3(0, 1.4, 0)); l.lookAt(l.position.x, l.position.y - 10, l.position.z); const hp = new RectAreaLightHelper(l); hp.userData.noAO = true; l.add(hp); l.name = 'Panel light'; }
  l.userData = { ...l.userData, group: 'Interior', kelvin: 3000, custom: true };
  kelvinToColor(3000, l.color);
  l.name += ' ' + lightN++;
  viewer.modelRoot.add(l);
  viewer.lights.push(l);
  S.scene.interior = true;
  viewer.applyInteriorLights();
  gizmo.attach(l);
  refresh();
  toast('Light added at the view centre. Drag the arrows to place it.');
}
function removeLight(l) {
  if (gizmo.object === l) gizmo.detach();
  l.parent?.remove(l); l.dispose?.();
  viewer.lights.splice(viewer.lights.indexOf(l), 1);
  viewer.requestRender(); refresh();
}

// ---------- Materials ----------
const matEd = new MaterialEditor(viewer, {
  refresh: () => { if (activeTab === 'materials') refresh(); },
  persist: () => persistSoon(),
  modelKey: () => modelKey,
  setRenderMode: (m) => { viewer.setRenderMode(m); refresh(); },
});
window.__mat = matEd;
const autoPbr = new AutoPBR(viewer); window.__autopbr = autoPbr;
function setSelection(m) { matEd.select(m); }
function paneMaterials(p) {
  head(p, 'Materials', 'Click any surface in the view to select its material. Click glass again to reach what is behind it.');
  if (viewer.model) {
    const n = [...autoPbr.orig.keys()].length;
    toggle(p, { label: 'Enhance materials automatically', hint: 'Adds what files usually lack: relief and roughness worked out from colour maps, a fine grain on plain plaster and paint, real metal for chrome, steel and brass, sheen on fabrics, and light shining through leaves, marble, porcelain, curtains and skin.' + (n ? ` ${n} materials enhanced.` : ''), value: S.scene.autoPBR !== false, onChange: async (v) => {
      S.scene.autoPBR = v; persistSoon();
      if (v) { await autoPbr.run(); viewer.applyGlass(); viewer.applySection(); matEd.assignKeys(); toast('Materials enhanced.'); }
      else { matEd.select(null); const k = autoPbr.revert(); matEd.assignKeys(); toast(k ? `${k} materials back as in the file.` : 'Nothing to undo.'); }
      refresh();
    } });
  }
  matEd.pane(p);
}

// ---------- Effects pane ----------
function paneEffects(p) {
  head(p, 'Effects', 'Post-processing, lens, colour grading, atmosphere and weather.');
  const F = S.fx, fx = () => viewer.applyFX();
  let s = section(p, 'Ambient occlusion', { note: 'GTAO' });
  toggle(s, { label: 'Enabled', value: F.ao, onChange: (v) => { F.ao = v; fx(); } });
  slider(s, { label: 'Radius', min: 0.05, max: 3, step: 0.01, value: F.aoRadius, def: DEF.fx.aoRadius, fmt: fmt.m, hint: 'How far a corner casts its shading, in real metres. Detail finer than the screen can resolve is held at the smallest size that still renders cleanly, so from far back the lower end of this slider stops making a difference.', onInput: (v) => { F.aoRadius = v; fx(); } });
  slider(s, { label: 'Strength', min: 0, max: 1.5, step: 0.01, value: F.aoIntensity, def: DEF.fx.aoIntensity, fmt: fmt.pct, onInput: (v) => { F.aoIntensity = v; fx(); } });
  slider(s, { label: 'Indoors', min: 0, max: 1, step: 0.01, value: F.aoInterior ?? 0.45, def: DEF.fx.aoInterior, fmt: fmt.pct, hint: 'How much of the strength is kept while the camera is inside the building. Rooms have little direct light to hide the shading, so less looks more natural.', onInput: (v) => { F.aoInterior = v; fx(); } });
  s = section(p, 'Reflections', { note: S.cam.quality === 'high' ? 'screen space' : 'needs High quality' });
  toggle(s, { label: 'Enabled', hint: 'Reflects the room in its own floors. Only surfaces lying flat are reflected, and only what is on screen: the renderer keeps no record of which materials are polished, so a floor is the one surface this can be sure about, and a reflection of something off the edge of the view has nothing to draw from and fades out. Curved and upright surfaces keep the environment reflection they already have. High quality only.', value: F.ssr !== false, onChange: (v) => { F.ssr = v; if (v) leaveLiteStill(); fx(); refresh(); } });
  slider(s, { label: 'Strength', min: 0, max: 1, step: 0.01, value: F.ssrStrength ?? DEF.fx.ssrStrength, def: DEF.fx.ssrStrength, fmt: fmt.pct, hint: 'How polished the floors read. The angle still governs: a reflection is strongest looking along a floor and barely there looking straight down at it, as it is in life.', onInput: (v) => { F.ssrStrength = v; fx(); } });
  s = section(p, 'Bounced light', { note: S.cam.quality === 'high' ? 'screen space' : 'needs High quality' });
  toggle(s, { label: 'Enabled', hint: 'Light that has bounced off one surface on to another: a sunlit patch of floor lifting the wall above it, a red wall warming the boards beside it, green thrown up under a soffit from a lawn. This adds light rather than only tinting, so it lifts shade the way bounced light really does - which is most of what makes a room read as lit rather than painted. Each point gathers the half-dome above it and keeps track of what is blocking what, so light does not cross a wall. Gathered from what is on screen, so a window behind you contributes nothing, though the patch of floor it lights usually does; a room with no window of its own needs the baked daylight instead. Runs on the still frame, High quality only.', value: F.bleed !== false, onChange: (v) => { F.bleed = v; if (v) leaveLiteStill(); fx(); refresh(); } });
  slider(s, { label: 'Strength', min: 0, max: 2, step: 0.01, value: F.bleedStrength ?? DEF.fx.bleedStrength, def: DEF.fx.bleedStrength, fmt: fmt.pct, hint: 'How much of the gathered light is added back. The surface keeps its own colour and brightness either way - this sets how far bounced light lifts what is in shade. Past about 150% shadows start to go flat and milky, which is the look of too much bounce.', onInput: (v) => { F.bleedStrength = v; fx(); } });
  s = section(p, 'Bloom');
  toggle(s, { label: 'Enabled', value: F.bloom, onChange: (v) => { F.bloom = v; fx(); } });
  slider(s, { label: 'Strength', min: 0, max: 1.5, step: 0.01, value: F.bloomStrength, def: DEF.fx.bloomStrength, fmt: fmt.n(2), onInput: (v) => { F.bloomStrength = v; fx(); } });
  slider(s, { label: 'Radius', min: 0, max: 1, step: 0.01, value: F.bloomRadius, def: DEF.fx.bloomRadius, fmt: fmt.n(2), onInput: (v) => { F.bloomRadius = v; fx(); } });
  slider(s, { label: 'Threshold', min: 0, max: 6, step: 0.05, value: F.bloomThreshold, def: DEF.fx.bloomThreshold, fmt: fmt.n(2), onInput: (v) => { F.bloomThreshold = v; fx(); } });
  s = section(p, 'Light shafts', { open: F.shafts });
  toggle(s, { label: 'Enabled', hint: 'Sunlight seen in the air as beams, through windows, skylights and openings, sharp where it comes in and softer further on. Costs some speed; on High and Balanced quality.', value: !!F.shafts, onChange: (v) => { F.shafts = v; if (v) leaveLiteStill(); fx(); } });
  slider(s, { label: 'Strength', min: 0, max: 3, step: 0.01, value: F.shaftStrength ?? 1.6, def: DEF.fx.shaftStrength, fmt: fmt.pct, hint: 'How bright the beams are.', onInput: (v) => { F.shaftStrength = v; fx(); } });
  slider(s, { label: 'Dust in the air', min: 0, max: 1, step: 0.01, value: F.shaftDust ?? 0.4, def: DEF.fx.shaftDust, fmt: fmt.pct, hint: 'How much dust or haze catches the light: more makes the beams denser and shorter-reaching.', onInput: (v) => { F.shaftDust = v; fx(); } });
  s = section(p, 'Depth of field', { open: F.dof });
  toggle(s, { label: 'Enabled', value: F.dof, onChange: (v) => { F.dof = v; if (v) leaveLiteStill(); fx(); } });
  slider(s, { label: 'Focus distance', min: 0.3, max: 80, step: 0.1, value: F.focus, def: DEF.fx.focus, fmt: fmt.m, onInput: (v) => { F.focus = v; fx(); } });
  slider(s, { label: 'Foreground blur', hint: 'How soft things in front of the focus distance become.', min: 0, max: 1, step: 0.01, value: F.dofNear ?? 0.4, def: DEF.fx.dofNear, fmt: fmt.pct, onInput: (v) => { F.dofNear = v; fx(); } });
  slider(s, { label: 'Background blur', hint: 'How soft things behind the focus distance become, more the further away they are.', min: 0, max: 1, step: 0.01, value: F.dofFar ?? 0.5, def: DEF.fx.dofFar, fmt: fmt.pct, onInput: (v) => { F.dofFar = v; fx(); } });
  button(row(s), { label: 'Pick focus point', ic: 'target', onClick: () => { if (!F.dof) { F.dof = true; fx(); } setMode('focus'); } });
  s = section(p, 'Lens');
  toggle(s, { label: 'Lens flare', hint: 'Glow, starburst and lens reflections when the camera looks towards the sun.', value: F.flare !== false, onChange: (v) => { F.flare = v; viewer.requestRender(3); persistSoon(); refresh(); } });
  if (F.flare !== false) slider(s, { label: 'Lens flare strength', min: 0, max: 2, step: 0.01, value: F.flareStrength ?? 1, def: DEF.fx.flareStrength, fmt: fmt.pct, hint: 'How strong the flare gets when the sun itself is in the picture. The starburst, the blown centre and the coloured reflections all scale with it; a sun just outside the frame stays a quiet glow whatever this is set to.', onInput: (v) => { F.flareStrength = v; fx(); } });
  slider(s, { label: 'Vignette', min: 0, max: 1, step: 0.01, value: F.vignette, def: DEF.fx.vignette, fmt: fmt.pct, onInput: (v) => { F.vignette = v; fx(); } });
  slider(s, { label: 'Chromatic aberration', min: 0, max: 1, step: 0.01, value: F.ca, def: DEF.fx.ca, fmt: fmt.pct, onInput: (v) => { F.ca = v; fx(); } });
  slider(s, { label: 'Film grain', min: 0, max: 0.15, step: 0.005, value: F.grain, def: DEF.fx.grain, fmt: fmt.n(3), onInput: (v) => { F.grain = v; fx(); } });
  slider(s, { label: 'Sharpen', min: 0, max: 1, step: 0.01, value: F.sharpen, def: DEF.fx.sharpen, fmt: fmt.pct, onInput: (v) => { F.sharpen = v; fx(); } });
  slider(s, { label: 'Clarity', min: 0, max: 1, step: 0.01, value: F.clarity ?? DEF.fx.clarity, def: DEF.fx.clarity, fmt: fmt.pct, hint: 'Contrast at a wide radius, which is what separates one plane, material or depth from the next. Unlike Contrast under Colour grading it leaves the overall brightness and the two ends of the range alone, so it adds body without crushing the shadows; unlike Sharpen it works over several pixels, so it does not bite at edges.', onInput: (v) => { F.clarity = v; fx(); } });
  toggle(s, { label: 'SMAA anti-aliasing', value: F.smaa, onChange: (v) => { F.smaa = v; fx(); } });
  s = section(p, 'Colour grading');
  slider(s, { label: 'White balance', min: -1, max: 1, step: 0.01, value: F.temp, def: DEF.fx.temp, fmt: (v) => (v > 0 ? 'Warm ' : v < 0 ? 'Cool ' : '') + Math.round(Math.abs(v) * 100), onInput: (v) => { F.temp = v; fx(); } });
  slider(s, { label: 'Tint', min: -1, max: 1, step: 0.01, value: F.tint, def: DEF.fx.tint, fmt: (v) => (v > 0 ? 'Magenta ' : v < 0 ? 'Green ' : '') + Math.round(Math.abs(v) * 100), onInput: (v) => { F.tint = v; fx(); } });
  slider(s, { label: 'Saturation', min: 0, max: 2, step: 0.01, value: F.sat, def: DEF.fx.sat, fmt: fmt.pct, onInput: (v) => { F.sat = v; fx(); } });
  slider(s, { label: 'Contrast', min: 0.5, max: 1.5, step: 0.01, value: F.contrast, def: DEF.fx.contrast, fmt: fmt.pct, onInput: (v) => { F.contrast = v; fx(); } });
  slider(s, { label: 'Brightness', min: -1, max: 1, step: 0.01, value: F.bright, def: DEF.fx.bright, fmt: fmt.n(2), onInput: (v) => { F.bright = v; fx(); } });
  s = section(p, 'Atmosphere & weather');
  slider(s, { label: 'Fog', hint: 'Aerial perspective: how much haze there is at the far side of the building, with the colour following the horizon. Read against the size of what is loaded, so the same setting looks the same across a house and across a city block.', min: 0, max: 0.03, step: 0.0005, value: S.scene.fog, def: DEF.scene.fog, fmt: (v) => `${(v * 1000).toFixed(1)}`, onInput: (v) => { S.scene.fog = v; viewer.applyFog(); } });
  segmented(s, { label: 'Weather', value: S.scene.weather, options: [['none', 'Clear'], ['rain', 'Rain'], ['snow', 'Snow']], onChange: (v) => {
    S.scene.weather = v; weather.set(v, S.scene.dust);
    if (v !== 'none' && S.env.mode === 'sky') { if (weather.prevCloud === undefined) weather.prevCloud = S.sun.cloud; S.sun.cloud = Math.max(weather.prevCloud, S.scene.gloom ?? 0.45); sunChanged(); viewer.applyFog(); }
    else if (v === 'none' && weather.prevCloud !== undefined) { S.sun.cloud = weather.prevCloud; weather.prevCloud = undefined; sunChanged(); viewer.applyFog(); }
    persistSoon(); refresh();
  } });
  if (S.scene.weather !== 'none' && S.env.mode === 'sky') slider(s, { label: 'Grey sky with the weather', hint: 'How overcast rain or snow makes the sky. At 0% the weather falls from the sky as you set it under Light, sunshine included; higher turns the light greyer and dimmer.', min: 0, max: 1, step: 0.01, value: S.scene.gloom ?? 0.45, def: 0.45, fmt: fmt.pct,
    onInput: (v) => { S.scene.gloom = v; S.sun.cloud = Math.max(weather.prevCloud ?? 0, v); sunChanged(); viewer.applyFog(); }, onChange: () => persistSoon() });
  if (S.scene.weather === 'rain') slider(s, { label: 'Thunder and lightning', hint: 'A storm: lightning flashes, a bolt now and then in the distance, and thunder after it. 0% is none; higher brings strikes more often and brighter, from about one every 45 seconds up to one every few seconds.', min: 0, max: 1, step: 0.01, value: S.scene.storm ?? 0, def: 0, fmt: fmt.pct,
    onInput: (v) => { S.scene.storm = v; }, onChange: () => persistSoon() });
  if (S.scene.weather === 'rain') slider(s, { label: 'Raindrops on the lens', hint: 'Small drops of rain on the camera lens, some sharp and some soft and out of focus, gathering and drying off in turn. Only out in the open, not under a roof.', min: 0, max: 1, step: 0.01, value: S.scene.lensRain ?? 0.3, def: 0.3, fmt: fmt.pct,
    onInput: (v) => { S.scene.lensRain = v; }, onChange: () => persistSoon() });
  if (S.scene.weather === 'snow') slider(s, { label: 'Snow lying', hint: 'How much snow lies on the ground, roofs, pergolas, sills and trees: a dusting at the low end, a thick cover at the top. Only on surfaces open to the sky.', min: 0, max: 1, step: 0.01, value: S.scene.snow ?? 0.6, def: 0.6, fmt: fmt.pct,
    onInput: (v) => { S.scene.snow = v; weather.applySnow(); }, onChange: () => persistSoon() });
  if (S.scene.weather === 'snow') slider(s, { label: 'Snow sheen', hint: 'How much the lying snow shines: at 0% dull, fresh powder; higher gives a smooth satin glow that catches the sun and sky, softer in some patches than others.', min: 0, max: 1, step: 0.01, value: S.scene.snowSheen ?? 0.35, def: 0.35, fmt: fmt.pct,
    onInput: (v) => { S.scene.snowSheen = v; weather.applySnow(); }, onChange: () => persistSoon() });
  if (S.scene.weather === 'snow') slider(s, { label: 'Snow on roads', hint: 'How much snow stays on roads compared with everywhere else. Traffic keeps the middle clearest; what is left lies along the edges. Roads are found by their material name (road, asphalt, tarmac, street, driveway and the like).', min: 0, max: 1, step: 0.01, value: S.scene.snowRoad ?? 0.15, def: 0.15, fmt: fmt.pct,
    onInput: (v) => { S.scene.snowRoad = v; weather.applySnow(); }, onChange: () => persistSoon() });
  if (S.scene.weather === 'snow') button(row(s), { label: 'Another snow pattern', kind: 'sm', title: 'Lay the patches of snow and bare ground out differently.', onClick: () => { S.scene.snowSeed = 1 + Math.floor(Math.random() * 9999); weather.applySnow(); persistSoon(); } });
  toggle(s, { label: 'Birds', hint: 'Small birds and doves fly around the building, land on its roofs, walls and ledges, and take off when you come close. Hidden while a section cut is on. Kiwi are placed by hand: Scene › Objects.', value: S.fx.birds !== false, onChange: (v) => { birds.setEnabled(v); persistSoon(); refresh(); } });
  if (S.fx.birds !== false) slider(s, { label: 'How many birds', min: 0, max: 16, step: 1, value: S.fx.birdCount ?? 7, def: 7, fmt: fmt.int, onInput: (v) => { S.fx.birdCount = v; }, onChange: (v) => { birds.setCount(v); persistSoon(); } });
  toggle(s, { label: 'Grass on lawns', hint: 'Short grass around you when you are close to a lawn. Lawns are found by their material or object name (grass, lawn, turf), and the grass keeps off paths, planters and anything standing on them.', value: S.fx.grass !== false, onChange: (v) => { grass.setEnabled(v); persistSoon(); refresh(); } });
  if (S.fx.grass !== false) {
    slider(s, { label: 'Grass height', hint: 'How long the grass is, from a close-mown lawn to one that has not been cut in a while. It only makes the blades taller, not thicker.', min: 0.02, max: 0.22, step: 0.01, value: S.fx.grassHeight ?? 0.07, def: 0.07, fmt: fmt.cm,
      onInput: (v) => { S.fx.grassHeight = v; viewer.requestRender(); }, onChange: () => persistSoon() });
    slider(s, { label: 'How thick the grass is', hint: 'Tufts per square metre. Thicker grass costs more to draw, and the Fast quality setting halves it again. The lawn is laid out afresh when you let go of the slider.', min: 4, max: 80, step: 1, value: S.fx.grassDensity ?? 30, def: 30, fmt: (v) => `${Math.round(v)} per m²`,
      onInput: (v) => { S.fx.grassDensity = v; }, onChange: (v) => { S.fx.grassDensity = v; grass.rescatter(); persistSoon(); } });
    slider(s, { label: 'Dry weeds', hint: 'Coarse straw-coloured stalks gone to seed, standing above the grass. At 100% about a third of the lawn is weed.', min: 0, max: 1, step: 0.01, value: S.fx.grassWeeds ?? 0, def: 0, fmt: fmt.pct,
      onInput: (v) => { S.fx.grassWeeds = v; viewer.requestRender(); }, onChange: () => persistSoon() });
    slider(s, { label: 'Flowering weeds', hint: 'Daisies and dandelions: low leaves with white and yellow heads on thin stems. At 100% about one tuft in nine is a flower.', min: 0, max: 1, step: 0.01, value: S.fx.grassFlowers ?? 0, def: 0, fmt: fmt.pct,
      onInput: (v) => { S.fx.grassFlowers = v; viewer.requestRender(); }, onChange: () => persistSoon() });
  }
  toggle(s, { label: 'Ambient sound', hint: 'An outdoor evening in the background: birds, a breeze, the neighbourhood far off. Quieter and duller when the camera is indoors. Starts with your first click or tap.', value: S.fx.ambient !== false, onChange: (v) => { S.fx.ambient = v; if (v && !walk.sound.muted) walk.sound.ensure(); syncAmbient(); persistSoon(); refresh(); } });
  if (S.fx.ambient !== false) slider(s, { label: 'Ambient volume', min: 0, max: 1, step: 0.01, value: S.fx.ambientVol ?? 0.6, def: 0.6, fmt: fmt.pct, onInput: (v) => { S.fx.ambientVol = v; syncAmbient(); }, onChange: () => persistSoon() });
  toggle(s, { label: 'Dust in the air', hint: 'Slow drifting motes, best in sunlit interiors.', value: S.scene.dust, onChange: (v) => { S.scene.dust = v; weather.set(S.scene.weather, v); } });

  // Doors, windows and the camera live here rather than under Scene: they are things done to the view of
  // the model, not to the model itself. Both only need `s`, which this pane declares above.
  // Doors and windows that open and close.
  {
    const O = openings.S, c = openings.counts, any = c.door + c.window;
    s = section(p, 'Doors & windows', { note: !any ? 'none found' : O.on ? `${c.doorOn + c.windowOn} working` : 'off' });
    const det = s.parentElement; doorsPane = det.open;
    det.addEventListener('toggle', () => { doorsPane = det.open; if (!det.open && openSel) { openSel = null; refresh(); } });
    s.append(h('small', { class: 'mat-note', text: viewer.isPhone
      ? 'On phones, doors and windows stay fixed so the building can draw in fewer parts. Open this model on a computer to swing them.'
      : any
      ? `Found ${c.door} door${c.door === 1 ? '' : 's'} and ${c.window} window${c.window === 1 ? '' : 's'}. Click one in the view to open or close it; in walk mode, right-click it or press E facing it. While this section is open, a click picks one to set up below.`
      : 'No parts named as doors or windows were found in this model. Parts are recognised by names such as Door, Sliding door or Window (or CAD prefixes like DOO - 12 and WD - 3).' }));
    if (any) {
      toggle(s, { label: 'Doors open and close', value: O.on, onChange: (v) => { O.on = v; openings.refresh(); persistSoon(); refresh(); } });
      if (O.on && c.window) toggle(s, { label: 'Windows open too', hint: 'Each opening sash tilts out from its top edge, like an awning window. Frames and fixed panes stay put.', value: O.windows, onChange: (v) => { O.windows = v; openings.refresh(); persistSoon(); refresh(); } });
      if (O.on) { const r = row(s, 'fill'); button(r, { label: 'Open all', onClick: () => openings.all(true) }); button(r, { label: 'Close all', onClick: () => openings.all(false) }); }
    }
    const R = openSel;
    if (R && openings.list.includes(R)) {
      const E = O.edit[R.key] || {}, set = (patch) => { const n = { ...E, ...patch }; if (!n.type) delete n.type; if (!n.flip) delete n.flip; if (!n.stack) delete n.stack; if (Object.keys(n).length) O.edit[R.key] = n; else delete O.edit[R.key]; openings.apply(R); persistSoon(); refresh(); };
      const card = h('div', { class: 'level' });
      card.append(h('div', { class: 'level-head' }, h('b', { text: R.name || (R.kind === 'door' ? 'Door' : 'Window') }), h('small', { class: 'mat-note', text: R.kind === 'door' ? 'door' : 'window' })));
      const typeNow = E.type || 'auto';
      const autoName = { swing: 'swings', slide: 'slides', awning: 'tilts', fold: 'folds', off: 'stays' }[R.auto.type] || 'stays';
      segmented(card, { label: 'Moves', value: typeNow, options: [['auto', `Auto (${autoName})`], ['swing', 'Swing'], ['slide', 'Slide'], ['fold', 'Fold'], ['awning', 'Tilt'], ['off', 'Off']], hint: 'Swing: hinged at one side. Slide: runs along a track. Fold: a bifold, its panels folding up concertina-style against the jamb. Tilt: an awning window, hinged along its top. Off: stays as modelled.', onChange: (v) => set({ type: v === 'auto' ? undefined : v }) });
      if (R.type === 'fold') segmented(card, { label: 'Stacks', value: E.stack || 'auto', options: [['auto', 'Auto'], ['start', 'One end'], ['end', 'Other end'], ['both', 'Both ends']], hint: 'Which jamb the folded panels gather against. Auto: both ends for five panels or more, else one end.', onChange: (v) => set({ stack: v === 'auto' ? undefined : v }) });
      const r = row(card, 'fill');
      if (R.type !== 'off') {
        button(r, { label: R.flip ? 'Other way (on)' : 'Other way', title: 'Swing or fold to the other side, slide the other way, or tilt inwards', onClick: () => set({ flip: !E.flip }) });
        button(r, { label: openings.isOpen(R) ? 'Close' : 'Open', kind: 'primary', onClick: () => { openings.toggle(R); setTimeout(refresh, 50); } });
      }
      card.append(h('small', { class: 'mat-note', text: R.type === 'off' ? 'This one stays as modelled.' : 'Saved with this model.' }));
      s.append(card);
    }
  }

  s = section(p, 'Camera');
  slider(s, { label: 'Focal length', hint: '35 mm full-frame equivalent. 16–24 mm suits interiors.', min: 12, max: 100, step: 1, value: S.cam.focal, def: DEF.cam.focal, fmt: fmt.mm, onInput: (v) => { S.cam.focal = v; viewer.applyFocal(); } });
  toggle(s, { label: 'Keep verticals straight', hint: 'Two-point perspective, like a shift lens.', value: S.cam.verticals, onChange: (v) => { S.cam.verticals = v; viewer.requestRender(); } });
  segmented(s, { label: 'View', value: S.cam.projection || 'perspective', options: [['perspective', 'Perspective'], ['ortho', 'Orthographic']],
    hint: 'Perspective is what an eye or a camera sees: parallel lines converge and nearer things look bigger. Orthographic has no vanishing point, so a wall square to the camera is drawn at one scale all the way across and can be measured off the screen \u2014 the way an elevation or a plan is drawn.',
    onChange: (v) => { S.cam.projection = v; viewer.setProjection(v); persistSoon(); } });
  toggle(s, { label: 'Refine when still', hint: 'Once you stop moving, the view is drawn over and over with the sampling shifted a little each time and the results averaged, the way an offline renderer builds an image out of many samples. Edges, reflections and shading settle over about a second, and it costs nothing while you are moving, because it only runs when nothing is. Turn it off if you would rather the picture never changed after you let go.', value: F.refine !== false, onChange: (v) => { F.refine = v; if (v) leaveLiteStill(); fx(); } });
  button(row(s), { label: 'Frame model', ic: 'home', onClick: () => viewer.fitView() });
}

// ---------- Hotspots pane ----------
let placing = false;
// Part of the Tour pane: pin notes to the building; each hotspot remembers the camera view it was saved with.
function paneHotspots(p) {
  const s = section(p, 'Hotspots', { note: String(hotspots.list.length) });
  if (hotspots.active >= 0 || placing) s.parentElement.open = true; // a pin being edited or added shows its details
  s.append(h('p', { class: 'lede', text: 'Pin notes to the building. Each hotspot remembers the camera view it was saved with. Double-click a pin to edit it and drag it somewhere else.' }));
  const r = row(s, 'fill');
  button(r, { label: placing ? 'Click the model…' : 'Add hotspot', ic: 'plus', kind: 'primary', onClick: () => setMode(placing ? 'orbit' : 'place') });
  toggle(s, { label: 'Show hotspots in the view', value: hotspots.visible, onChange: (v) => { hotspots.setVisible(v); } });
  toggle(s, { label: 'Fly to the saved view on click', hint: 'Clicking a hotspot always opens its description; this also moves the camera to the view saved with it.', value: S.cam.hsFly !== false, onChange: (v) => { S.cam.hsFly = v; hotspots.flyOnClick = v; persistSoon(); } });
  const list = h('div', { class: 'list' });
  hotspots.list.forEach((hs, i) => {
    const it = h('div', { class: 'item', role: 'button', tabindex: 0, 'aria-current': String(i === hotspots.active) });
    it.innerHTML = `<span class="n">${i + 1}</span><span class="t"><b></b><small></small></span><span class="acts"></span>`;
    paintHotspot(it.querySelector('.n'), hs.color);
    it.querySelector('b').textContent = hs.title; it.querySelector('small').textContent = hs.type === 'interior' ? 'Interior' : 'Exterior';
    const acts = it.querySelector('.acts');
    acts.append(button(null, { ic: 'up', kind: 'sm icon ghost', title: 'Move up', onClick: (e) => { e.stopPropagation(); hotspots.move(i, -1); } }));
    acts.append(button(null, { ic: 'down', kind: 'sm icon ghost', title: 'Move down', onClick: (e) => { e.stopPropagation(); hotspots.move(i, 1); } }));
    acts.append(button(null, { ic: 'trash', kind: 'sm icon ghost danger', title: 'Delete', onClick: (e) => { e.stopPropagation(); hotspots.remove(i); } }));
    const go = () => hotspots.select(i);
    it.addEventListener('click', go); it.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    list.append(it);
  });
  s.append(hotspots.list.length ? list : h('div', { class: 'empty', text: 'No hotspots yet. Choose Add hotspot, then click a surface.' }));
  const i = hotspots.active, hs = hotspots.list[i];
  if (hs) {
    const e = section(p, `Hotspot ${i + 1}`);
    e.parentElement.open = true;
    const t = h('input', { class: 'field', id: 'hs-title', value: hs.title, 'aria-label': 'Title' });
    t.addEventListener('input', () => hotspots.patch(i, { title: t.value }, true));
    t.addEventListener('change', () => refresh());
    const d = h('textarea', { class: 'field', id: 'hs-body', rows: 4, 'aria-label': 'Description', placeholder: 'What should people notice here?' }); d.value = hs.body || '';
    d.addEventListener('input', () => hotspots.patch(i, { body: d.value }, true));
    e.append(h('label', { for: 'hs-title', text: 'Title', style: 'font-size:12px' }), t, h('label', { for: 'hs-body', text: 'Description', style: 'font-size:12px' }), d);
    segmented(e, { label: 'Type', value: hs.type, options: [['exterior', 'Exterior'], ['interior', 'Interior']], onChange: (v) => { hotspots.patch(i, { type: v }); } });
    const sw = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Hotspot colour' });
    for (const c of HS_COLORS) {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(hs.color === c.id), 'aria-label': c.name, title: c.name, style: `--c: var(--dot-${c.id})` });
      b.addEventListener('click', () => hotspots.patch(i, { color: c.id }));
      sw.append(b);
    }
    e.append(h('span', { class: 'ctl-label', text: 'Colour', style: 'font-size:12px' }), sw);
    const imgs = hs.images || [];
    const th = h('div', { class: 'hs-thumbs' });
    imgs.forEach((src, k) => {
      const t = h('div', { class: 'hs-thumb' }, h('img', { src, alt: `Picture ${k + 1}` }));
      t.querySelector('img').addEventListener('click', () => openPicture(i, k));
      t.append(button(null, { ic: 'x', kind: '', title: 'Remove picture', onClick: () => { hotspots.patch(i, { images: imgs.filter((_, j) => j !== k) }); } }));
      th.append(t);
    });
    if (imgs.length < 8) th.append(h('button', { type: 'button', class: 'hs-thumb add', title: 'Add pictures', 'aria-label': 'Add pictures', html: icon('plus'), onclick: () => { const f = $('#file-hs-img'); f.dataset.i = i; f.value = ''; f.click(); } }));
    e.append(h('span', { class: 'ctl-label', text: `Pictures${imgs.length ? ` · ${imgs.length}` : ''}`, style: 'font-size:12px' }), th);
    const rr = row(e, 'fill');
    button(rr, { label: 'Save current view', ic: 'camera', onClick: () => { hotspots.patch(i, { view: viewer.getView() }); toast('View saved to this hotspot.'); } });
    button(rr, { label: 'Go to view', onClick: () => hotspots.select(i) });
    const mv = row(e, 'fill');
    const on = hotspots.editing === i;
    button(mv, { label: on ? 'Done moving' : 'Move pin', ic: 'move', kind: on ? 'primary' : '', title: 'Drag the pin over the model to put it somewhere else. Double-clicking a pin does the same.', onClick: () => { if (on) hotspots.stopEdit(); else hotspots.edit(i); } });
    if (on) e.append(h('small', { class: 'note', text: 'Drag the pin in the view to move it. Press Esc or choose Done moving when it is in place.' }));
  }
}
// Pictures are scaled to at most 1280 px and kept as JPEG so they stay small (transparent areas turn white).
async function shrinkImage(file, max = 1280) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  return c.toDataURL('image/jpeg', 0.82);
}
$('#file-hs-img').addEventListener('change', async (e) => {
  const i = +e.target.dataset.i, hs = hotspots.list[i]; if (!hs) return;
  const files = [...e.target.files].filter((f) => f.type.startsWith('image/')).slice(0, 8 - (hs.images?.length || 0));
  const out = [];
  for (const f of files) { try { out.push(await shrinkImage(f)); } catch (err) { toast(`${f.name} could not be read as an image.`, 'error'); } }
  if (out.length) { hotspots.patch(i, { images: [...(hs.images || []), ...out] }); toast(out.length === 1 ? 'Picture added.' : `${out.length} pictures added.`); }
});
hotspots.addEventListener('change', () => { if (activeTab === 'tour') refresh(); syncNav(); persistSoon(); });
hotspots.addEventListener('edit', () => { syncNav(); persistSoon(); });
hotspots.addEventListener('editrequest', () => { if (mode === 'place') setMode('orbit'); showTab('tour'); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && hotspots.editing >= 0 && !e.target.closest?.('input, textarea')) hotspots.stopEdit(); });
hotspots.addEventListener('select', () => { syncNav(); if (activeTab === 'tour') refresh(); });

// ---------- Tour pane ----------
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function paneTour(p) {
  head(p, 'Tour', 'Pin hotspots, walk through the building at eye level, or script a camera path to present it.');
  paneHotspots(p);
  let s = section(p, 'Walk mode', { note: 'first person' });
  button(row(s, 'fill'), { label: walk.active ? 'Exit walk' : 'Start walking here', ic: 'walk', kind: walk.active ? '' : 'primary', onClick: () => toggleWalk(true) });
  toggle(s, { label: 'Third-person avatar', hint: 'Follow your avatar through the building. Press Q to switch while walking.', value: walk.thirdPerson, onChange: (v) => walk.setThirdPerson(v) });
  toggle(s, { label: 'Avatar shadow', hint: 'Your avatar casts a real sun shadow. The shadow is redrawn as you move, which costs some speed on very large models.', value: walk.avatarShadow, onChange: (v) => walk.setAvatarShadow(v) });
  select(s, { label: 'Avatar', value: walk.avatarKind, hint: 'Which figure you walk as. Each one is fetched the first time you choose it; the robot stands in until it arrives.',
    options: AVATARS.map((a) => [a.id, a.file && !walk.robots[a.id] ? (walk.avatarFailed.has(a.id) ? `${a.name} (unavailable)` : `${a.name} (loading)`) : a.name]),
    onChange: (v) => { walk.setAvatar(v); const A = AVATARS.find((a) => a.id === v);
      if (A?.file && !walk.robots[v]) toast(walk.avatarFailed.has(v) ? `${A.name} could not be loaded, so the robot stays.` : `${A.name} is still loading; it appears as soon as it is ready.`); } });
  const AV = AVATARS.find((a) => a.id === walk.avatarKind);
  if (AV?.credit) {
    const c = AV.credit;
    const made = c.author
      ? `<a href="${c.url}" target="_blank" rel="noopener">“${c.title}”</a> by ${c.author}, <a href="${c.licenseUrl}" target="_blank" rel="noopener">${c.license}</a>. Textures resized and animated in 3Dbuildings.ai Explorer.`
      : `“${c.title}”. Resized, re-rigged and animated in 3Dbuildings.ai Explorer.${AV.restricted ? ` ${AV.restricted}.` : ''}`;
    s.append(h('small', { style: 'color:var(--faint);font-size:11px;margin-top:-6px', html: `${AV.name}: ${made}` }));
  }
  segmented(s, { label: 'Wings', value: walk.wingKind, hint: 'Which wings open when you fly (F). Fairy: light, see-through wings. Angel: large feathered wings.', options: [['fairy', 'Fairy'], ['angel', 'Angel']], onChange: (v) => { walk.setWings(v).then(() => refresh()); } });
  if (walk.wingKind === 'angel') s.append(h('small', { style: 'color:var(--faint);font-size:11px;margin-top:-6px', html: `Angel wings: <a href="${WINGS_CREDIT.url}" target="_blank" rel="noopener">“${WINGS_CREDIT.title}”</a> by ${WINGS_CREDIT.author}` }));
  toggle(s, { label: 'Blaster drawn', hint: 'Press G while walking. You always start without it. Click to fire, T to spray the 3Dbuildings.ai logo.', value: walk.armed, onChange: (v) => walk.setArmed(v) });
  slider(s, { label: 'Eye height (first person)', min: 0.8, max: 2.2, step: 0.01, value: walk.eye, def: 1.6, fmt: fmt.m, onInput: (v) => { walk.eye = v; } });
  slider(s, { label: 'Walking speed', hint: 'Hold Shift to jog at about two and a half times this. Crouching is up to 2.1 m/s, crawling 1.3 m/s.', min: 1, max: 4.5, step: 0.1, value: walk.speed, def: 1.6, fmt: (v) => `${(+v).toFixed(1)} m/s · run ${(v * walk.sprint).toFixed(1)}`, onInput: (v) => { walk.speed = v; } });
  toggle(s, { label: 'Sound effects', hint: 'Shots, impacts, footsteps by surface, jumps, the blaster and the spray can.', value: !walk.sound.muted, onChange: (v) => { walk.sound.setMuted(!v); syncSoundBtn(); syncAmbient(); } });
  slider(s, { label: 'Volume', min: 0, max: 1, step: 0.01, value: walk.sound.vol, def: 0.7, fmt: fmt.pct, onInput: (v) => { walk.sound.setVolume(v); }, onChange: () => syncSoundBtn() });
  toggle(s, { label: 'Ambient sound', hint: 'An outdoor evening in the background of the building scene: birds, a breeze, the neighbourhood far off. Quieter and duller indoors. Also under Effects.', value: S.fx.ambient !== false, onChange: (v) => { S.fx.ambient = v; if (v) walk.sound.ensure(); syncAmbient(); persistSoon(); } });
  slider(s, { label: 'Mouse sensitivity', min: 0.2, max: 3, step: 0.05, value: walk.sens, def: 1, fmt: (v) => `${(+v).toFixed(2)}×`, onInput: (v) => { walk.sens = v; } });
  s.append(h('div', { class: 'keys' }, h('kbd', { text: 'W A S D' }), h('span', { text: 'Move, or the arrow keys' }), h('kbd', { text: 'Shift' }), h('span', { text: 'Run (hold)' }), h('kbd', { text: 'Space' }), h('span', { text: 'Jump' }), h('kbd', { text: 'Ctrl' }), h('span', { text: 'Crouch (hold). C also crouches' }), h('kbd', { text: 'Alt' }), h('span', { text: 'Lie down and crawl (hold)' }), h('kbd', { text: 'G' }), h('span', { text: 'Draw or put away the blaster (over-the-shoulder view)' }), h('kbd', { text: 'Left click' }), h('span', { text: 'Fire (hold for automatic)' }), h('kbd', { text: 'Right click' }), h('span', { text: 'Aim (hold): zooms in over the shoulder, steadier shots' }), h('kbd', { text: 'T' }), h('span', { text: 'Spray the 3Dbuildings.ai logo on the surface in front' }), h('kbd', { text: 'R' }), h('span', { text: 'Repair damage (with Damage on)' }), h('kbd', { text: 'F' }), h('span', { text: 'Wings: flap to take off and climb (hold or keep pressing, up to 20 m), then glide down' }), h('kbd', { text: 'E' }), h('span', { text: 'Get into a car (or onto the scooter) placed from Scene › Objects, or out of it. W/S drive, A/D steer, Space handbrake, H horn while held (a bell on the scooter); a flick of H, under a quarter of a second, works the headlamps instead' }), h('kbd', { text: 'Q' }), h('span', { text: 'Avatar or first-person view' }), h('kbd', { text: 'Click' }), h('span', { text: 'Capture the mouse to aim; Esc releases it' }), h('kbd', { text: 'Wheel' }), h('span', { text: 'Camera distance behind the avatar' }), h('kbd', { text: 'Esc' }), h('span', { text: 'Release the mouse; press again to leave walk mode' })));

  if (walk.combat.sprays.length) button(row(s, 'fill'), { label: `Remove spray tags (${walk.combat.sprays.length})`, ic: 'trash', onClick: () => { walk.combat.clearSprays(); refresh(); } });

  const D = walk.damage;
  s = section(p, 'Damage', { note: D.enabled ? 'on' : 'off' });
  toggle(s, { label: 'Breakable glass, vehicles and figures', hint: 'Shoot windows to shatter them, walls to dig craters, vehicles to dent them until they smoke, burn and explode, and people and animal figures to break them apart. Driving into a car dents both of them where they met. Turning this off repairs everything.', value: D.enabled, onChange: (v) => { D.setEnabled(v); if (v) toast('Damage on. Draw the blaster with G while walking. R or Repair puts everything back.'); refresh(); } });
  const n = D.cars.length, nf = D.figures.length;
  const found = [n ? `${n} vehicle${n === 1 ? '' : 's'}` : '', nf ? `${nf} ${nf === 1 ? 'person or animal' : 'people and animals'}` : ''].filter(Boolean).join(' and ');
  s.append(h('div', { class: 'note', text: found ? `${found[0].toUpperCase() + found.slice(1)} found in this model.` : 'No vehicles, people or animals found in this model. Pick them below if it has any.' }));
  const rb = button(row(s, 'fill'), { label: D.count ? 'Repair everything' : 'Nothing to repair', ic: 'wrench', id: 'dmg-repair', onClick: () => { D.repair(); toast('Everything repaired.'); syncRepair(); } });
  rb.disabled = !D.count;
  const r0 = row(s, 'fill');
  const pick = (m) => () => { if (walk.active) walk.exit(); setMode(mode === m ? 'orbit' : m); };
  button(r0, { label: mode === 'vehicle' ? 'Cancel' : 'Pick a vehicle', ic: 'car', kind: mode === 'vehicle' ? 'primary' : '', onClick: pick('vehicle') });
  button(r0, { label: mode === 'figure' ? 'Cancel' : 'Pick a figure', ic: 'person', kind: mode === 'figure' ? 'primary' : '', onClick: pick('figure') });
  s.append(h('small', { style: 'color:var(--faint);font-size:11px', text: 'Found by their names: car, truck, van, bus…; person, man, woman, child, pedestrian, figure…; dog, cat, horse, bird… Pick one that was missed, or click a wrongly found one to undo it. Kept for this model.' }));

  const PP = walk.people, nw = PP.walkers.length, still = PP.stillCounts();
  s = section(p, 'People', { note: PP.enabled && nw ? `${nw} walking` : PP.enabled ? '' : 'still' });
  toggle(s, { label: 'People walk around', hint: 'Standing people in the model get a skeleton fitted automatically and stroll a few metres around where they were placed, keeping clear of walls, steps, each other and you. Shoot one and it flinches and runs. Seated, flat cut-out and posed figures stay as they are. The view redraws while they move, which costs some speed on very large models.', value: PP.enabled, onChange: (v) => { PP.setEnabled(v); refresh(); } });
  if (PP.enabled) {
    const parts = Object.entries(still).map(([k, c]) => `${c} ${STILL[k] || (k === 'limit' ? 'over the limit of 24' : k)}`);
    const msg = PP.queue.length ? 'Fitting skeletons…' : nw ? `${nw} ${nw === 1 ? 'person walks' : 'people walk'} about.` : 'No standing people found. People are found by name (person, man, woman, pedestrian…) or with Pick a figure.';
    s.append(h('div', { class: 'note', text: parts.length ? `${msg} Staying still: ${parts.join(', ')}.` : msg }));
  }

  // NPCs: people figures who give out quests. Walk up to one and right-click it to read its quest.
  const figs = npcs.figures(), nn = npcs.list.length;
  s = section(p, 'NPCs', { note: nn ? `${nn}` : '' });
  s.append(h('div', { class: 'note', text: figs.length ? 'Make a person an NPC to give it a quest. In walk mode it wears a gold ! and you right-click it, from up to ' + TALK + ' m away, to read the quest.' : 'No people found in this model. People are found by name, or with Pick a figure above.' }));
  for (const f of figs) {
    const r = npcs.recordOf(f), label = figLabel(f.name) || 'Figure';
    toggle(s, { label, value: !!r, onChange: (v) => { npcs.setNPC(f, v); } });
    if (!r) continue;
    const card = h('div', { class: 'npc-card' });
    const nm = h('input', { class: 'field', value: r.name || '', 'aria-label': `${label}: name`, placeholder: 'Name' });
    const tt = h('input', { class: 'field', value: r.title || '', 'aria-label': `${label}: quest title`, placeholder: 'Quest title' });
    const tx = h('textarea', { class: 'field', rows: 4, 'aria-label': `${label}: quest text`, placeholder: 'What does this person ask of you? A blank line starts a new paragraph.' }); tx.value = r.text || '';
    nm.addEventListener('change', () => { r.name = nm.value.trim(); npcs.changed(); });
    tt.addEventListener('change', () => { r.title = tt.value.trim(); npcs.changed(); });
    tx.addEventListener('change', () => { r.text = tx.value; npcs.changed(); });
    card.append(nm, tt, tx);
    if (r.accepted) { const again = h('button', { class: 'chip', type: 'button', text: 'Offer the quest again' }); again.addEventListener('click', () => { r.accepted = false; npcs.sync(); npcs.changed(); }); card.append(again); }
    s.append(card);
  }

  s = section(p, 'Camera path', { note: tour.keys.length > 1 ? mmss(tour.duration()) : '' });
  // Turning slowly on the spot belongs with the other ways of showing the building off, not with the lens
  // settings. It keeps the still-image passes on, the way a played tour does, and it turns whichever way the
  // view was last dragged - pushing the building to the left and watching it carry on that way is what
  // people expect, and the opposite reads as the control fighting them.
  toggle(s, { label: 'Auto-rotate', value: S.cam.autoRotate,
    hint: 'Turns the view slowly around the building. It carries on the way you last dragged, and keeps sharpening, depth of field and ambient occlusion on while it moves. A stop button appears over the view.',
    onChange: (v) => { S.cam.autoRotate = v; viewer.applyFocal(); syncTourFX(); syncSpinStop(); refresh(); persistSoon(); } });

  const r = row(s, 'fill');
  button(r, { label: 'Add current view', ic: 'plus', onClick: () => { tour.addCurrent(); } });
  button(r, { label: 'From hotspots', ic: 'pin', onClick: () => {
    if (!hotspots.list.length) { toast('Add some hotspots first.'); return; }
    tour.set(hotspots.list.map((hs, i) => ({ ...hs.view, sky: tour.skyNow(), dur: 3.5, hold: 3, hs: i })));
    toast(`Tour built from ${hotspots.list.length} hotspots.`);
  } });
  const list = h('div', { class: 'list' });
  tour.keys.forEach((k, i) => {
    const it = h('div', { class: 'item' });
    it.innerHTML = `<span class="n">${i + 1}</span><span class="t"><b></b><small></small></span><span class="acts"></span>`;
    it.querySelector('b').textContent = k.hs !== undefined && hotspots.list[k.hs] ? hotspots.list[k.hs].title : `View ${i + 1}`;
    const sm = it.querySelector('small');
    sm.textContent = i === 0 ? 'Start' : '';
    if (i > 0) {
      const d = h('input', { type: 'number', min: 0.5, max: 30, step: 0.5, value: k.dur, class: 'field', style: 'width:58px;height:22px;padding:0 4px;font:11px var(--f-mono)', 'aria-label': `Seconds to reach view ${i + 1}` });
      d.addEventListener('change', () => { k.dur = Math.max(0.5, +d.value || 4); tour.emit(); });
      d.addEventListener('click', (e) => e.stopPropagation());
      sm.append('travel ', d, ' s');
    }
    // The time of day the view was taken at, so a path meant to run from morning to dusk can be read at a
    // glance - and so it is obvious which views predate this and carry no sky of their own.
    if (k.sky?.sun?.hour !== undefined) {
      const hh = Math.floor(k.sky.sun.hour), mm = Math.round((k.sky.sun.hour - hh) * 60);
      sm.append(h('span', { class: 'chip', style: 'margin-left:6px;padding:0 5px;font:11px var(--f-mono)',
        title: 'The sun and sky saved with this view. Playing the path moves the light between them.',
        text: `${String(hh % 24).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}` }));
    }
    const acts = it.querySelector('.acts');
    // Re-take where the camera stands for this view, leaving its light and its timing alone - the counterpart
    // of the sun button beside it. Between the two, a view can be re-aimed or re-lit without being rebuilt
    // and losing its place in the path.
    acts.append(button(null, { ic: 'camera', kind: 'sm icon ghost', title: 'Move this view to where the camera is now',
      onClick: (e) => {
        e.stopPropagation();
        const vw = viewer.getView();
        k.pos = vw.pos; k.target = vw.target; k.focal = vw.focal;
        tour.emit();
        toast(`View ${i + 1} re-aimed at ${Math.round(k.focal)} mm.`);
      } }));
    // Re-take the light for this view without moving it. Needed for paths made before views carried a sky,
    // and whenever the sun has been set differently since the view was added.
    acts.append(button(null, { ic: 'sun', kind: 'sm icon ghost', title: k.sky?.sun?.hour === undefined
      ? 'Save the sun and sky as they are now to this view' : 'Replace this view\u2019s saved sun and sky with the current one',
      onClick: (e) => {
        e.stopPropagation();
        k.sky = tour.skyNow();
        tour.emit();
        const hh = Math.floor(k.sky.sun.hour), mm = Math.round((k.sky.sun.hour - hh) * 60);
        toast(`View ${i + 1} now holds the light at ${String(hh % 24).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}.`);
      } }));
    acts.append(button(null, { ic: 'up', kind: 'sm icon ghost', title: 'Move up', onClick: (e) => { e.stopPropagation(); tour.move(i, -1); } }));
    acts.append(button(null, { ic: 'trash', kind: 'sm icon ghost danger', title: 'Delete', onClick: (e) => { e.stopPropagation(); tour.remove(i); } }));
    // Going to a view means going to its moment as well: the camera flies and the light travels with it.
    it.addEventListener('click', () => { viewer.flyTo(k, 1); tour.flySky(k.sky, 1); });
    list.append(it);
  });
  s.append(tour.keys.length ? list : h('div', { class: 'empty', text: 'Frame a view and choose Add current view. Two or more views make a path.' }));
  const pr = row(s, 'fill');
  button(pr, { label: tour.playing ? 'Pause' : 'Play tour', ic: tour.playing ? 'pause' : 'play', kind: 'primary', onClick: () => togglePlay() });
  button(pr, { label: 'Record video', ic: 'rec', onClick: () => recordTour() });
  toggle(s, { label: 'Loop', value: tour.loop, onChange: (v) => { tour.loop = v; } });
  toggle(s, { label: 'Keep effects while playing', hint: 'Normally the costly still-image passes - ambient occlusion, reflections, bounced colour, depth of field, smooth edges - switch off while the camera moves and come back when it stops. Keep them on for a tour meant to be watched or recorded. Expect a lower frame rate, more so on a laptop or phone.', value: !!S.fx.tourFX, onChange: (v) => { S.fx.tourFX = v; syncTourFX(); persistSoon(); } });
  if (tour.keys.length) button(row(s), { label: 'Clear path', kind: 'danger sm', onClick: () => tour.set([]) });
}
// While a tour plays with the option on, the viewer is told not to drop into its navigation quality.
// Auto-rotate is shown for its looks too, so it holds the still-image passes exactly as a played tour does.
// The quest log. It is handed the parts of the app whose doings it counts; it reaches into none of them.
const quests = new Quests({ viewer, walk, drive: walk?.drive, openings, hotspots, props, npcs,
  onQuestChange: () => { if (activeTab === 'tour') refresh(); paintQuests(); persistSoon(); } });
window.__quests = quests;
quests.addEventListener('change', () => paintQuests());
quests.addEventListener('finished', () => persistSoon());
function paintQuests() {
  const book = document.getElementById('quest-list');
  if (book && !document.getElementById('quest-book').hidden) quests.render(book);
  const tr = document.getElementById('quest-track');
  if (tr) quests.renderTracker(tr);
  const b = document.getElementById('walk-quests');
  if (b) b.classList.toggle('has', quests.active().some((q) => quests.status(q) === 'ready'));
}
function toggleQuestBook(on) {
  const el = document.getElementById('quest-book'); if (!el) return;
  el.hidden = on === undefined ? !el.hidden : !on;
  if (!el.hidden) quests.render(document.getElementById('quest-list'));
}

function syncTourFX() {
  viewer.holdEffects = !!((tour.playing && S.fx.tourFX) || S.cam.autoRotate);
  viewer.requestRender(2);
}
tour.addEventListener('change', () => {
  syncTourFX(); buildTourBar(); syncSpinStop(); if (activeTab === 'tour') refresh();
  $('#tour-hud').hidden = !tour.playing;
  $('#tour-play').innerHTML = icon(tour.playing ? 'pause' : 'play');
  $('#nav-hud').classList.toggle('playing', tour.playing); // keep the button in view while a tour runs
  if (tour.playing) setBottomSheet(null); // tour bar owns the bottom; close Time of day / Settings
  persistSoon();
});
// The progress line is one length per view, each in that view's hotspot colour, so a glance says which part
// of the tour is playing without reading the clock. A tour built from plain views has no colours to take, so
// those lengths use the accent and the count beside them says which view of how many.
function buildTourBar() {
  const bar = $('#tour-bar'); if (!bar) return;
  bar.replaceChildren(...tour.keys.map((k) => {
    const hs = k.hs !== undefined ? hotspots.list[k.hs] : null;
    const seg = h('span', { class: 'seg' }, h('i'));
    if (hs) { seg.style.setProperty('--accent', `var(--dot-${hs.color || 'sky'})`); seg.title = hs.title || ''; }
    return seg;
  }));
  bar.dataset.n = tour.keys.length;
}
tour.addEventListener('progress', (e) => {
  const bar = $('#tour-bar'), segs = bar ? [...bar.children] : [];
  if (segs.length !== tour.keys.length) { buildTourBar(); return; }
  // Where the play head is, in views rather than in seconds: each view holds one length of the line.
  const n = segs.length || 1, at = Math.min(n - 1e-6, e.detail * n);
  segs.forEach((seg, i) => {
    const fill = seg.firstElementChild;
    fill.style.width = `${Math.max(0, Math.min(1, at - i)) * 100}%`;
    seg.classList.toggle('done', at > i + 1);
  });
  const cur = Math.min(n, Math.floor(at) + 1);
  $('#tour-n').textContent = `${cur}/${n}`;
  $('#tour-t').textContent = `${mmss(tour.t)} / ${mmss(tour.total)}`;
});
tour.addEventListener('hold', (e) => { const k = tour.keys[e.detail]; if (k && k.hs !== undefined) hotspots.select(k.hs, false); else if (e.detail < 0) hotspots.deselect(); });
tour.addEventListener('end', () => { $('#tour-hud').hidden = true; syncTourFX(); });
function togglePlay() {
  if (walk.active) walk.exit();
  if (tour.playing) { tour.pause(); return; }
  if (tour.keys.length < 2) {
    if (hotspots.list.length >= 2) tour.set(hotspots.list.map((hs, i) => ({ ...hs.view, dur: 3.5, hold: 3, hs: i })));
    else { toast('Add two or more views under Tour to play a camera path.'); return; }
  }
  tour.play(tour.t >= tour.total || tour.t === 0);
}
async function recordTour() {
  if (tour.keys.length < 2) { toast('Add two or more views first.'); return; }
  try {
    $('#tour-rec').hidden = false;
    toast('Recording. The video saves when the tour ends.');
    const { blob, ext } = await tour.record();
    $('#tour-rec').hidden = true;
    await saveFile(`${slug(viewer.modelInfo?.name)}-tour.${ext}`, blob);
  } catch (e) { $('#tour-rec').hidden = true; toast(e.message, 'error'); }
}
$('#tour-stop').addEventListener('click', () => tour.stop());

// ---------- Capture pane ----------
const gallery = [];
const SIZES = [['view', 'Viewport'], ['1920x1080', '1920 × 1080 · Full HD'], ['2560x1440', '2560 × 1440 · QHD'], ['3840x2160', '3840 × 2160 · 4K'], ['2048x2048', '2048 × 2048 · Square'], ['1080x1350', '1080 × 1350 · Portrait'], ['custom', 'Custom']];
const cap = { size: '1920x1080', w: 3000, h: 2000, format: 'png', transparent: false };
function capSize() {
  if (cap.size === 'view') { const pr = Math.min(2, devicePixelRatio || 1); return [Math.round(viewer.width * pr), Math.round(viewer.height * pr)]; }
  if (cap.size === 'custom') return [Math.min(8192, Math.max(64, cap.w | 0)), Math.min(8192, Math.max(64, cap.h | 0))];
  return cap.size.split('x').map(Number);
}
function paneCapture(p) {
  head(p, 'Capture', 'High-resolution stills of interior and exterior views, rendered with every effect on.');
  let s = section(p, 'Output');
  select(s, { label: 'Size', value: cap.size, options: SIZES, onChange: (v) => { cap.size = v; refresh(); } });
  if (cap.size === 'custom') {
    const g = h('div', { class: 'grid2' });
    const w = h('input', { class: 'field', type: 'number', min: 64, max: 8192, value: cap.w, 'aria-label': 'Width in pixels' });
    const hh = h('input', { class: 'field', type: 'number', min: 64, max: 8192, value: cap.h, 'aria-label': 'Height in pixels' });
    w.addEventListener('change', () => (cap.w = +w.value)); hh.addEventListener('change', () => (cap.h = +hh.value));
    g.append(w, hh); s.append(g);
  }
  segmented(s, { label: 'Format', value: cap.format, options: [['png', 'PNG'], ['jpg', 'JPEG']], onChange: (v) => { cap.format = v; if (v === 'jpg') cap.transparent = false; refresh(); } });
  if (cap.format === 'png') toggle(s, { label: 'Transparent background', hint: 'Hides sky, ground and bloom for cut-outs.', value: cap.transparent, onChange: (v) => (cap.transparent = v) });
  const [W, H] = capSize();
  s.append(h('small', { style: 'color:var(--faint);font-family:var(--f-mono)', text: `${W} × ${H} px · aspect ${(W / H).toFixed(2)} · framing follows the viewport width` }));

  s = section(p, 'Camera', { note: `${Math.round(S.cam.focal)} mm` });
  const vr = h('div', { class: 'grid2' });
  button(vr, { label: 'Hero exterior', onClick: () => viewer.fitView() });
  button(vr, { label: 'Eye level', onClick: () => eyeLevel() });
  button(vr, { label: 'Aerial', onClick: () => aerial(0.9) });
  button(vr, { label: 'Plan view', onClick: () => aerial(1.5) });
  s.append(vr);
  toggle(s, { label: 'Keep verticals straight', value: S.cam.verticals, onChange: (v) => { S.cam.verticals = v; viewer.requestRender(); } });

  const r = row(p, 'fill');
  button(r, { label: 'Capture view', ic: 'camera', kind: 'primary', onClick: () => captureNow() });
  button(r, { label: 'Every hotspot', ic: 'pin', title: 'Render one image per hotspot view', onClick: () => captureHotspots() });

  s = section(p, 'Captures', { note: String(gallery.length) });
  if (!gallery.length) s.append(h('div', { class: 'empty', text: 'Captures appear here. Interior and exterior views are labelled automatically.' }));
  else {
    const g = h('div', { class: 'gallery' });
    gallery.forEach((it, i) => {
      const card = h('div', { class: 'shot' });
      const im = h('button', { class: 'img', type: 'button', title: 'Open', html: `<img src="${it.url}" alt="${it.label} capture ${it.w} by ${it.h}">` });
      im.addEventListener('click', () => openLightbox(i));
      const capEl = h('div', { class: 'cap' }, h('span', { class: 'tag' + (it.label === 'Interior' ? ' int' : ''), text: it.label }), h('span', { text: `${it.w}×${it.h}` }));
      const acts = h('span', { class: 'row' });
      acts.append(button(null, { ic: 'download', kind: 'sm icon ghost', title: 'Save', onClick: () => saveFile(it.name, it.blob) }));
      acts.append(button(null, { ic: 'trash', kind: 'sm icon ghost danger', title: 'Remove', onClick: () => { URL.revokeObjectURL(it.url); gallery.splice(i, 1); refresh(); } }));
      capEl.append(acts);
      card.append(im, capEl); g.append(card);
    });
    s.append(g);
    if (gallery.length > 1) button(row(s), { label: 'Save all as .zip', ic: 'download', onClick: saveAll });
  }

  s = section(p, 'Export', { open: false });
  s.append(h('p', { class: 'lede', text: 'The model exports as glTF binary with your material edits, inside a .zip.' }));
  const er = row(s, 'fill');
  button(er, { label: 'Model (.glb)', ic: 'download', onClick: exportGLB });
  button(er, { label: 'Project (.json)', ic: 'save', onClick: exportProject });
}
function eyeLevel() {
  const t = viewer.controls.target.clone(), c = viewer.camera.position.clone();
  const fy = walk.floorAt(new THREE.Vector3(c.x, Math.min(c.y, (viewer.bounds?.max.y ?? 10) + 1), c.z), 0) ?? (viewer.bounds?.min.y ?? 0);
  const eye = fy + 1.6;
  viewer.flyTo({ pos: [c.x, eye, c.z], target: [t.x, eye, t.z] }, 1);
}
function aerial(k) {
  const b = viewer.coreBounds || viewer.bounds; if (!b) return;
  const c = b.getCenter(new THREE.Vector3()), sz = b.getSize(new THREE.Vector3());
  const R = Math.max(sz.x, sz.z) * 0.62 / Math.tan(THREE.MathUtils.degToRad(viewer.camera.fov) / 2);
  const dir = viewer.camera.position.clone().sub(viewer.controls.target).setY(0).normalize();
  const el = k > 1.2 ? 1.5 : 0.75;
  const pos = c.clone().addScaledVector(dir, Math.cos(el) * R + 0.01); pos.y = c.y + Math.sin(el) * R;
  viewer.flyTo({ pos: pos.toArray(), target: [c.x, b.min.y, c.z] }, 1.1);
}
async function captureNow(label) {
  const [w, hgt] = capSize();
  const interior = viewer.isInterior();
  const hide = [$('#hs-layer'), $('#m-layer')];
  try {
    $('#busy').hidden = false; $('#busy').textContent = `Rendering ${w} × ${hgt}…`;
    await new Promise((r) => setTimeout(r, 30));
    const blob = await viewer.capture({ width: w, height: hgt, format: cap.format, transparent: cap.transparent && cap.format === 'png' });
    if (!blob) throw new Error('empty');
    const kind = interior ? 'Interior' : 'Exterior';
    const n = gallery.length + 1;
    const name = `${slug(viewer.modelInfo?.name)}-${slug(label || kind)}-${w}x${hgt}-${String(n).padStart(2, '0')}.${cap.format}`;
    gallery.unshift({ blob, url: URL.createObjectURL(blob), w, h: hgt, label: kind, name });
    if (activeTab === 'capture') refresh();
    toast(`${kind} view captured at ${w} × ${hgt}.`);
    return true;
  } catch (e) {
    console.error(e);
    toast('The capture failed, probably because the size is too large for this graphics card. Try a smaller size.', 'error');
    return false;
  } finally { $('#busy').hidden = true;  }
}
async function captureHotspots() {
  if (!hotspots.list.length) { toast('There are no hotspots to capture.'); return; }
  const prev = viewer.getView();
  for (const hs of hotspots.list) {
    await viewer.flyTo(hs.view, 0);
    viewer.renderFrame(0);
    await new Promise((r) => setTimeout(r, 60));
    if (!(await captureNow(hs.title))) break;
  }
  viewer.flyTo(prev, 0);
  showTab('capture');
}
async function saveAll() {
  const files = {};
  for (const it of gallery) files[it.name] = new Uint8Array(await it.blob.arrayBuffer());
  const zip = zipSync(files, { level: 0 });
  saveFile(`${slug(viewer.modelInfo?.name)}-captures.zip`, new Blob([zip], { type: 'application/zip' }));
}
let lbItem = null;
function openLightbox(i) {
  const it = gallery[i]; lbItem = it;
  $('#lb-img').src = it.url; $('#lb-info').textContent = `${it.label} · ${it.w} × ${it.h} · ${(it.blob.size / 1e6).toFixed(1)} MB`;
  $('#lb-status').textContent = ''; if (!$('#lightbox').open) $('#lightbox').showModal();
}
const dataBlob = (url) => { const [head, b64] = url.split(','); const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: head.slice(5, head.indexOf(';')) }); };
function openPicture(i, k) {
  const hs = hotspots.list[i], url = hs?.images?.[k]; if (!url) return;
  const blob = dataBlob(url);
  lbItem = { url, blob, name: `${slug(hs.title)}-${k + 1}.${blob.type === 'image/png' ? 'png' : 'jpg'}` };
  $('#lb-img').src = url; $('#lb-info').textContent = `${hs.title} · picture ${k + 1} of ${hs.images.length}`;
  $('#lb-status').textContent = ''; if (!$('#lightbox').open) $('#lightbox').showModal();
}
hotspots.addEventListener('picture', (e) => openPicture(e.detail.i, e.detail.k));
$('#lb-close').addEventListener('click', () => { $('#lightbox').close(); });
$('#lb-save').addEventListener('click', () => { const it = lbItem; if (it) saveFile(it.name, it.blob); });
$('#lb-copy').addEventListener('click', async () => {
  const it = lbItem; if (!it) return;
  try {
    const blob = it.blob.type === 'image/png' ? it.blob : await new Promise((r) => { const c = document.createElement('canvas'); const im = $('#lb-img'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); c.toBlob(r, 'image/png'); });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Image copied to the clipboard.');
  } catch (e) { toast('Copying images is blocked here. Use Save image instead.', 'error'); }
});

// ---------- Export / import ----------
async function exportGLB() {
  if (!viewer.model) return;
  try {
    $('#busy').hidden = false; $('#busy').textContent = 'Exporting glTF…';
    // Export glass with its real transmission, not the fast-glass display settings.
    const glassMode = S.cam.glass;
    if (glassMode !== 'refractive') { S.cam.glass = 'refractive'; viewer.applyGlass(); }
    let glb;
    try { glb = await new GLTFExporter().parseAsync(viewer.model, { binary: true, onlyVisible: true, maxTextureSize: 1024 }); }
    finally { if (glassMode !== 'refractive') { S.cam.glass = glassMode; viewer.applyGlass(); } }
    const name = slug(viewer.modelInfo?.name);
    const zip = zipSync({ [`${name}.glb`]: new Uint8Array(glb) }, { level: 6 });
    await saveFile(`${name}-glb.zip`, new Blob([zip], { type: 'application/zip' }));
  } catch (e) { console.error(e); toast('Export failed: ' + (e.message || e), 'error'); }
  finally { $('#busy').hidden = true; }
}
function exportProject() {
  const data = { app: APP_NAME, version: 1, model: viewer.modelInfo?.name, settings: S, hotspots: hotspots.toJSON(), tour: tour.keys, view: viewer.getView(), materials: matEd.serialize(), splits: matEd.splitRecords(), quests: quests.toJSON(), vehicles: walk.damage.marks, objects: props.toJSON() };
  saveFile(`${slug(viewer.modelInfo?.name)}-project.json`, new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
}
async function applyProjectData(d) {
  if (d.settings) applySettings(d.settings);
  if (Array.isArray(d.hotspots)) hotspots.set(d.hotspots);
  if (Array.isArray(d.tour)) tour.set(d.tour);
  if (d.view) viewer.flyTo(d.view, 0.8);
  if (d.splits && viewer.model) { matEd.restoreSplits(d.splits); matEd.assignKeys(); }
  if (d.quests) quests.load(d.quests);
  if (d.materials && viewer.model) await matEd.load(d.materials, { replace: true });
  // Phones skip staged prop lists from projects; desktop restores them.
  if (Array.isArray(d.objects) && viewer.model && !viewer.isPhone) props.restore(d.objects);
  if (d.vehicles?.add && d.vehicles?.remove) { walk.damage.marks = d.vehicles; if (modelKey) persistNow(); }
  applyPhoneLiteRuntime();
  refresh(); persistSoon();
}
async function importProject(file) {
  try {
    const d = JSON.parse(await file.text());
    await applyProjectData(d);
    toast(`Project loaded${d.model ? ' from ' + d.model : ''}.`);
  } catch (e) { toast(`That file is not a ${APP_NAME} project.`, 'error'); }
}
$('#file-project').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importProject(f); e.target.value = ''; });
$('#file-hdri').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) { S.env.mode = 'hdri'; viewer.applyEnv(); viewer.loadHDRI(f).then(() => refresh()); } e.target.value = ''; });
// A model of your own: it joins the object library and goes straight into placing, so the next click in the view
// drops it. The file is read once and held as it came, so placing more of them costs nothing further.
$('#file-object').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (!/\.glb$/i.test(f.name)) { toast('Models have to be .glb files. A .gltf keeps its textures in separate files, which cannot be read from here.', 'error'); return; }
  if (f.size > 120 * 1048576) { toast(`${f.name} is ${(f.size / 1048576) | 0} MB, which is too large to place as an object.`, 'error'); return; }
  let asset;
  try {
    asset = addUserAsset(f.name, await f.arrayBuffer());
    const tpl = await props.template(asset); // fails here rather than on the first click if the file is broken
    const sz = tpl.userData.size;
    let tris = 0; tpl.traverse((o) => { if (o.isMesh && o.geometry) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    asset.note = `${sz ? `${sz.x.toFixed(1)} × ${sz.z.toFixed(1)} × ${sz.y.toFixed(1)} m · ` : ''}${Math.round(tris).toLocaleString()} tris`;
  } catch (err) {
    console.error(err);
    if (asset) removeUserAsset(asset.id);
    toast(`${f.name} could not be read as a model.`, 'error');
    refresh(); return;
  }
  objKind = 'yours';
  refresh(); // the card has to be on screen before it can be clicked
  const was = asset.rescaled && asset.rescaled !== 1
    ? ` It came in at ${asset.rescaled === 0.001 ? 'a thousand' : asset.rescaled === 0.01 ? 'a hundred' : 'a thousandth of'} times life size, so it has been scaled to fit.`
    : '';
  toast(`${asset.name} is in Objects, under Yours. Click its card, then click in the view to place it.${was}`);
});

// ---------- Model loading ----------
let sceneObjs = false; // the open model came with its own placed objects
async function handleFiles(list, opts = {}) {
  const files = [...list]; if (!files.length) return;
  const ext = (f) => f.name.split('.').pop().toLowerCase();
  if (files.every((f) => ['hdr', 'exr'].includes(ext(f)))) { S.env.mode = 'hdri'; viewer.applyEnv(); await viewer.loadHDRI(files[0]); showTab('light'); return; }
  if (files.length === 1 && ext(files[0]) === 'json') { importProject(files[0]); return; }
  if (walk.active) walk.exit(); tour.stop(); hotspots.deselect(); matEd.select(null); gizmo.detach(); measure.clear();
  loading.show('Opening ' + files[0].name, 0.05);
  try {
    const res = await loadFiles(files, viewer.renderer, (m, f) => loading.set(m, f));
    let meshCount = 0; res.object.traverse((o) => { if (o.isMesh) meshCount++; });
    let mergeInfo = null;
    // Vehicles are found (by name, or picked earlier) before parts are combined, so each keeps its own meshes.
    const marks = store.get(storeKey('file:' + res.file))?.dmg || { add: [], remove: [], figures: [] };
    const found = tagDestructibles(res.object, { unit: res.unit, upZ: res.upZ, marks });
    tagPlants(res.object, { unit: res.unit, upZ: res.upZ }); // walk and drive through trees and shrubs
    // Phones: skip opening tags so the whole building can merge (doors stay fixed). Desktop keeps openable doors.
    if (!viewer.isPhone) tagOpenings(res.object);
    if (!res.animations.length && meshCount > 300) {
      loading.set('Combining parts to speed up drawing', 0.9);
      await new Promise((r) => setTimeout(r, 20));
      mergeInfo = mergeStatic(res.object, { flat: !!viewer.isPhone });
    }
    loading.set('Preparing materials and shadows', 0.92);
    await new Promise((r) => setTimeout(r, 20));
    if (persistTimer) persistNow(); // finish saving the previous model before switching
    modelKey = storeKey('file:' + res.file);
    $('#empty-stage').hidden = true;
    matEd.clear();
    OUT_VIEW.seeded = false; OUT_VIEW.open.clear(); OUT_OPEN.clear();   // a new file, a new tree
    walk.damage.marks = { add: [...(marks.add || [])], remove: [...(marks.remove || [])], figures: [...(marks.figures || [])] };
    await viewer.setModel(res.object, { name: res.name, animations: res.animations, unit: res.unit, upZ: res.upZ, format: res.format, file: res.file });
    const saved = store.get(modelKey);
    if (saved?.S) applySettings(saved.S);
    if (!saved?.S) { S.plan.levels = []; S.scene.flip = [false, false, false]; Object.assign(S.section, { on: false, axis: 'y', flip: false }); }
    // NPCs: the model's saved ones; a scene that comes with its own gets those the first time.
    if (!Array.isArray(saved?.S?.npcs)) S.npcs = opts.npcs ? structuredClone(opts.npcs) : [];
    npcs.sync();
    viewer.setUnits(viewer.unit, viewer.upZ, false); // mirroring saved with this model
    if (!saved?.S?.openings) S.openings = { on: true, windows: true, edit: {}, v: 2 };
    openings.setup(); // doors and windows that open (read once the model is in place)
    // Fold frames and fixed panes back into the building so only moving leaves stay as extra draw calls.
    if (openings.list.length) {
      openings.releaseStaticsForMerge();
      loading.set('Combining frames for speed', 0.925);
      await new Promise((r) => setTimeout(r, 20));
      const absorbed = mergeStatic(viewer.model || res.object, { flat: !!viewer.isPhone });
      if (mergeInfo && absorbed) mergeInfo = { before: mergeInfo.before, after: absorbed.after, depth: absorbed.depth };
      else if (absorbed) mergeInfo = absorbed;
    }
    applyPhoneLiteRuntime();
    // Relief, roughness, metals, sheen and scattering the file did not carry (Materials › Enhance materials).
    autoPbr.forget();
    if (S.scene.autoPBR !== false) {
      loading.set('Enhancing materials', 0.93);
      await autoPbr.run((i, n) => loading.set(`Enhancing materials ${i} of ${n}`, 0.93 + 0.03 * (i / n)));
      viewer.applyGlass(); viewer.applySection();
    }
    // Surfaces the user carved out of a shared material are cut again before the edits that go on them.
    if (saved?.splits?.length) { loading.set('Restoring split surfaces', 0.955); matEd.restoreSplits(saved.splits); }
    if (saved?.quests) quests.load(saved.quests);
    matEd.assignKeys();
    let restored = 0;
    if (saved?.mats && Object.keys(saved.mats).length) { loading.set('Restoring your material edits', 0.96); restored = await matEd.load(saved.mats); }
    hotspots.set(saved?.hotspots || []);
    tour.set(saved?.tour || []);
    // Objects that come with the scene are put in once; after that the saved list is the truth (so removing one sticks).
    sceneObjs = !!opts.objects;
    props.restore(opts.objects && !saved?.sceneObjs ? (saved?.objs || []).concat(opts.objects) : saved?.objs || []);
    if (opts.project && !viewer.isPhone) {
      loading.set('Loading project', 0.94);
      const d = typeof opts.project === 'string' ? await (await fetch(opts.project)).json() : opts.project;
      await applyProjectData(d);
      applyPhoneLiteRuntime();
    } else if (saved?.view) viewer.flyTo(saved.view, 0); else { S.cam.focal = 28; viewer.applyFocal(); viewer.fitView(true); }
    if (opts.site && !Number.isFinite(S.site.lat)) Object.assign(S.site, opts.site);
    // The globe swings to the site and dives; as it gets close the building takes over, flying down from high above.
    if (globe.running) {
      const [lat, lon, where] = siteLocation();
      loading.set(where ? 'Flying to ' + where : 'Flying in', 1);
      const end = viewer.getView();
      viewer.flyTo(highAbove(end), 0);
      // Waits at country level for Enter before diving in.
      await globe.arrive(lat, lon, { body: S.site.body || 'earth', confirm: true, title: viewer.modelInfo?.name || 'Your building', subtitle: where || '', onHandover: () => { viewer.flyTo(end, 2.4); loading.hide(); } });
    } else loading.hide();
    const I = viewer.modelInfo;
    toast(`${I.name}: ${big(I.tris)} triangles, ${I.materials} materials${found.cars ? `, ${found.cars} vehicle${found.cars === 1 ? '' : 's'}` : ''}${found.figures ? `, ${found.figures} ${found.figures === 1 ? 'person or animal' : 'people and animals'}` : ''}${res.unit !== 1 ? `, scaled from ${res.unit === 0.001 ? 'millimetres' : 'centimetres'}` : ''}${mergeInfo && mergeInfo.after < mergeInfo.before ? `. ${mergeInfo.before} parts combined into ${mergeInfo.after} for speed` : ''}${restored ? `. ${restored} edited material${restored === 1 ? '' : 's'} restored` : ''}.`);
    showTab('scene', { open: false }); // the inspector stays folded until you open it
  } catch (e) {
    console.error(e);
    globe.stop(); loading.hide();
    toast(e.message || 'That file could not be opened.', 'error');
  }
}
$('#file-model').addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });
let dragDepth = 0;
addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; $('#drop').hidden = false; } });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#drop').hidden = true; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files); });

viewer.addEventListener('model', () => {
  const I = viewer.modelInfo;
  $('#model-name').textContent = I.name;
  $('#model-stats').textContent = I.size ? `${I.format} · ${big(I.tris)} tris · ${I.size.x.toFixed(1)} × ${I.size.z.toFixed(1)} × ${I.size.y.toFixed(1)} m` : '';
  if (S.section.height > (viewer.bounds?.max.y ?? 3) || S.section.height < (viewer.bounds?.min.y ?? 0)) S.section.height = +((viewer.bounds.min.y + viewer.bounds.max.y) * 0.5).toFixed(2);
});
viewer.addEventListener('busy', (e) => { $('#busy').hidden = !e.detail.on; if (e.detail.msg) $('#busy').textContent = e.detail.msg + '…'; });
viewer.addEventListener('error', (e) => toast(e.detail.msg, 'error'));

// ---------- Modes, picking, keyboard ----------
let mode = 'orbit', syncObjLater = null; // the handles of a selected object follow the mode
// The laser measurer follows the pointer each frame (registered here, once measure and mode exist).
viewer.addEventListener('beforeRender', () => {
  const on = walk.active && mode === 'measure' && !walk.drive?.active && !walk.seat && !walk.armed;
  const R = walk.robot; walk.tool = on ? 'laser' : null; if (R) R.tool = walk.tool;
  if (!on) { laser.hide(); return; }
  const cam = viewer.camera, look = new THREE.Vector3(); cam.getWorldDirection(look);
  let to = measure.hover.visible ? measure.hover.position.clone() : null, onSurface = !!to;
  if (!to) { const h = viewer.rayHit(cam.position, look, 60); onSurface = !!h; to = h ? h.point : cam.position.clone().addScaledVector(look, 30); }
  if (R) R.aimPoint = to;
  // From the meter in the avatar's hands; in first person, from just below and right of the view.
  const from = walk.thirdPerson && R?.group.visible ? R.laserWorld?.() : null;
  laser.show(from || cam.position.clone().addScaledVector(look, 0.3).add(new THREE.Vector3(0, -0.12, 0)).addScaledVector(new THREE.Vector3().crossVectors(look, new THREE.Vector3(0, 1, 0)).normalize(), 0.12), to, onSurface);
  if (!laser.last || laser.last.distanceToSquared(to) > 1e-6) { laser.last = to.clone(); walk.dirty = true; } // the avatar turns the meter to follow
});
function setMode(m) {
  const wasDrop = mode === 'walkdrop';
  if (m !== 'object') { placingId = null; props.cancel(); }
  mode = m;
  placing = m === 'place';
  measure.enable(m === 'measure');
  walk.clickTool = m === 'measure'; // in walk mode the left button measures instead of firing
  $('#btn-measure').setAttribute('aria-pressed', String(m === 'measure'));
  stage.dataset.mode = m; // picks the cursor for the tool
  syncObjLater?.();
  stage.classList.toggle('picking', m !== 'orbit'); // not 'crosshair': that class is the walk-mode aim mark
  if (wasDrop && m !== 'walkdrop') { dropGhost.visible = false; dropPoint = null; stage.classList.remove('no-drop'); viewer.requestRender(); }
  $('#btn-walk').setAttribute('aria-pressed', String(m === 'walkdrop' || walk.active));
  const txt = { measure: 'Click a start and an end point · Backspace undoes', place: 'Click a surface to place a hotspot', focus: 'Click the point to focus on', vehicle: 'Click a vehicle to make it breakable, or a breakable one to undo', object: 'Click where it goes · R or wheel turns it · Shift+click places another · Esc stops', figure: 'Click a person or animal to make it breakable, or a breakable one to undo', walkdrop: 'Click the ground where you want to start walking · Enter starts from this view' }[m];
  $('#mode-badge').hidden = !txt; $('#mode-text').textContent = txt || '';
  syncDims();
  if (activeTab === 'tour' || activeTab === 'scene') refresh();
}
const canvas = viewer.renderer.domElement;
let down = null;
// The measuring marker follows the pointer on the surface under it, once per frame at most.
let measureAt = null;
function measureHover(x, y) {
  if (measureAt) { measureAt.x = x; measureAt.y = y; return; }
  measureAt = { x, y };
  requestAnimationFrame(() => { const p = measureAt; measureAt = null; if (mode === 'measure') measure.move(viewer.pickSurface(p.x, p.y), p.x, p.y); });
}
let onCanvas = false;
canvas.addEventListener('pointerenter', () => { onCanvas = true; });
canvas.addEventListener('pointerleave', () => { onCanvas = false; measure.leave(); });
// While walking the view moves under a still pointer, so the marker follows each frame.
viewer.addEventListener('tick', () => { if (walk.active && mode === 'measure' && onCanvas && lastPointer && !down && !walk.locked) measureHover(lastPointer.x, lastPointer.y); });
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now(), b: e.button, giz: !!objGizmo.axis || !!gizmo.axis }; });

// ---------- Placed objects: select, move, turn, resize ----------
// Click a placed object to select it: it gets an outline, handles (Move, Turn, Size) and the object bar. Drag the
// selected object itself to slide it over whatever is under the pointer (onto a table, off a rug), or use the
// handles. Vehicles and the ridable kiwi keep their real size.
const objGizmo = new TransformControls(viewer.camera, canvas);
objGizmo.setSize(0.9);
const objGizmoHelper = objGizmo.getHelper(); objGizmoHelper.userData.noAO = true; objGizmoHelper.name = '__objgizmo';
viewer.scene.add(objGizmoHelper);
let objMode = 'translate', objDragging = false;
const obBar = $('#objbar');
function syncObjGizmo() {
  const it = props.selected, on = !!it && !walk.active && mode === 'orbit' && !it.fall && !props.dragging;
  if (on && objGizmo.object !== it.node) objGizmo.attach(it.node);
  if (!on && objGizmo.object) objGizmo.detach();
  if (on) {
    const m = objMode === 'scale' && !props.sizable(it) ? 'translate' : objMode;
    objGizmo.setMode(m); objGizmo.setSpace(m === 'translate' ? 'world' : 'local');
    objGizmo.showX = m !== 'rotate'; objGizmo.showZ = m !== 'rotate'; objGizmo.showY = true; // the up arrow raises and lowers it
  }
  viewer.requestRender();
}
function liveSize(it) {
  if (!objGizmo.dragging || objGizmo.mode !== 'scale') return it.size;
  const s = it.node.getWorldScale(new THREE.Vector3()); return objDragAxis === 'XYZ' ? THREE.MathUtils.clamp(s.x / it.shape.x, 0.1, 10) : it.size;
}
function syncObjBar() {
  const it = props.selected, show = !!it && !walk.active;
  obBar.hidden = !show; if (!show) return;
  $('#ob-name').textContent = it.asset.name;
  const sz = props.sizable(it), size = liveSize(it), m0 = objMode === 'scale' && !sz ? 'translate' : objMode;
  const shape = objGizmo.dragging && objGizmo.mode === 'scale' && objDragAxis !== 'XYZ' ? it.node.getWorldScale(new THREE.Vector3()).divideScalar(it.size) : it.shape;
  const real = Math.abs(size - 1) < 0.005 && Math.abs(shape.x - 1) + Math.abs(shape.y - 1) + Math.abs(shape.z - 1) < 0.015;
  $('#ob-size-box').hidden = !sz || m0 !== 'scale'; $('#ob-shape-box').hidden = !sz || m0 !== 'scale';
  $('#ob-real').hidden = !sz || m0 !== 'scale' || real;
  $('#ob-lift-box').hidden = m0 !== 'translate'; $('#ob-yaw-box').hidden = m0 !== 'rotate';
  const put = (id, v) => { const el = $(id); if (document.activeElement !== el) el.value = String(v); };
  const live = objGizmo.dragging ? new THREE.Vector3().setFromMatrixPosition(it.node.matrixWorld) : null;
  put('#ob-lift', (live && objGizmo.mode === 'translate' ? +(it.lift + live.y - props.worldPos(it).y).toFixed(2) : +it.lift.toFixed(2)));
  put('#ob-yaw', Math.round(THREE.MathUtils.radToDeg(objGizmo.dragging && objGizmo.mode === 'rotate' ? new THREE.Euler().setFromQuaternion(it.node.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y : it.yaw) + 360) % 360);
  put('#ob-sw', Math.round(shape.x * 100)); put('#ob-sh', Math.round(shape.y * 100)); put('#ob-sd', Math.round(shape.z * 100));
  obBar.querySelector('[data-m=scale]').hidden = !sz;
  if (document.activeElement !== $('#ob-size')) $('#ob-size').value = String(Math.log(size));
  $('#ob-size-v').textContent = `${Math.round(size * 100)}%`;
  const m = objMode === 'scale' && !sz ? 'translate' : objMode;
  obBar.querySelectorAll('#ob-mode button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.m === m)));
}
const syncObj = () => { syncObjGizmo(); syncObjBar(); };
syncObjLater = syncObjGizmo; window.__objGizmo = objGizmo;
props.addEventListener('select', syncObj);
props.addEventListener('change', syncObj);
walk.addEventListener('change', syncObj);
obBar.querySelectorAll('#ob-mode button').forEach((b) => b.addEventListener('click', () => { objMode = b.dataset.m; syncObj(); }));
$('#ob-size').addEventListener('input', (e) => {
  const it = props.selected; if (!it || it.fall) return;
  let v = +e.target.value; if (Math.abs(v) < 0.03) v = 0; // a catch at the real size
  it.size = THREE.MathUtils.clamp(Math.exp(v), 0.1, 10);
  props.setWorld(it.node, props.worldPos(it), it.yaw, props.scaleOf(it));
  $('#ob-size-v').textContent = `${Math.round(it.size * 100)}%`;
  viewer.shadowsDirty(); viewer.requestRender();
});
$('#ob-size').addEventListener('change', () => { const it = props.selected; if (it) { props.resize(it, it.size); $('#ob-size').blur(); } });
$('#ob-real').addEventListener('click', () => { const it = props.selected; if (!it) return; it.shape.set(1, 1, 1); props.resize(it, 1); });
$('#ob-lift').addEventListener('change', (e) => props.setLift(props.selected, +e.target.value));
$('#ob-yaw').addEventListener('change', (e) => { const it = props.selected; if (it) props.turn(it, THREE.MathUtils.degToRad(+e.target.value || 0) - it.yaw); });
for (const [id, i] of [['#ob-sw', 0], ['#ob-sh', 1], ['#ob-sd', 2]]) $(id).addEventListener('change', (e) => {
  const it = props.selected; if (!it) return;
  const a = it.shape.toArray(); a[i] = THREE.MathUtils.clamp((+e.target.value || 100) / 100, 0.1, 10); props.reshape(it, a);
});
$('#ob-remove').addEventListener('click', () => { props.remove(props.selected); toast('Object removed.'); });
$('#ob-x').addEventListener('click', () => props.select(null));
let objDragAxis = null, objDragStart = new THREE.Vector3();
objGizmo.addEventListener('dragging-changed', (e) => {
  viewer.controls.enabled = !e.value; objDragging = e.value;
  const it = props.selected; if (!it) return;
  if (e.value) { objDragAxis = objGizmo.axis; objDragStart.copy(it.node.scale); props.leave(it); props.untag(it); return; }
  const m = objGizmo.mode, ax = objDragAxis || '', up = m === 'translate' && ax.includes('Y');
  objDragAxis = null;
  props.adopt(it, { floor: m === 'translate' && !up, vertical: up, uniform: m === 'scale' && ax === 'XYZ' });
});
objGizmo.addEventListener('change', () => viewer.requestRender());
objGizmo.addEventListener('objectChange', () => {
  const n = objGizmo.object; if (!n) return;
  // The centre handle resizes it all ways at once; an axis or plane handle stretches it (its proportions change).
  if (objGizmo.mode === 'scale' && objDragAxis === 'XYZ') n.scale.copy(objDragStart).multiplyScalar(Math.max(1e-3, n.scale.x / objDragStart.x));
  viewer.shadowsDirty(); syncObjBar();
});
// Dragging the selected object itself (before the orbit controls see the press).
let objMove = null, objMoveAt = null;
stage.addEventListener('pointerdown', (e) => {
  if (e.target !== canvas || e.button !== 0 || e.pointerType === 'touch' && e.isPrimary === false) return;
  const it = props.selected;
  if (!it || mode !== 'orbit' || walk.active || tour.playing || activeTab === 'materials' || objGizmo.axis || gizmo.axis) return;
  const hit = viewer.pick(e.clientX, e.clientY);
  if (!hit || props.itemOf(hit.object) !== it) return;
  if (!props.grab(it, e.clientX, e.clientY)) return;
  e.stopPropagation(); e.preventDefault();
  canvas.setPointerCapture?.(e.pointerId);
  objMove = { id: e.pointerId }; canvas.classList.add('moving-obj'); syncObjGizmo();
}, { capture: true });
addEventListener('pointermove', (e) => {
  if (!objMove || e.pointerId !== objMove.id) return;
  if (objMoveAt) { objMoveAt.x = e.clientX; objMoveAt.y = e.clientY; return; }
  objMoveAt = { x: e.clientX, y: e.clientY };
  requestAnimationFrame(() => { const p = objMoveAt; objMoveAt = null; if (objMove) props.drag(p.x, p.y); });
});
const endObjMove = (e) => {
  if (!objMove || e.pointerId !== objMove.id) return;
  objMove = null; objMoveAt = null; canvas.classList.remove('moving-obj');
  props.drop(); syncObj();
};
addEventListener('pointerup', endObjMove); addEventListener('pointercancel', endObjMove);
// The pointer over a placed object: a pointing hand (click selects it); over the selected one, the move cursor.
let objHoverAt = null;
canvas.addEventListener('pointermove', (e) => {
  if (e.buttons || (!props.items.length && !openings.list.length) || objHoverAt) return;
  const x = e.clientX, y = e.clientY;
  objHoverAt = requestAnimationFrame(() => {
    objHoverAt = null;
    const ok = mode === 'orbit' && !walk.active && activeTab !== 'materials' && !objGizmo.axis;
    const h = ok ? viewer.pick(x, y) : null, it = h ? props.itemOf(h.object) : null;
    const door = h && !it ? openings.of(h) : null;
    canvas.classList.toggle('over-sel', !!it && it === props.selected);
    canvas.classList.toggle('over-obj', (!!it && it !== props.selected) || (!!door && (openings.usable(door) || openPaneOpen())));
  });
});
canvas.addEventListener('pointerleave', () => canvas.classList.remove('over-obj', 'over-sel'));
canvas.addEventListener('pointermove', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; if (mode === 'measure' && !down && e.pointerType !== 'touch') measureHover(e.clientX, e.clientY); else if (mode === 'object') props.hover(e.clientX, e.clientY); else if (mode === 'walkdrop' && !down) dropHover(e.clientX, e.clientY); });
// While placing an object, the wheel turns it instead of zooming.
stage.addEventListener('wheel', (e) => { if (mode !== 'object' || !props.placing) return; e.preventDefault(); e.stopPropagation(); props.rotate(-Math.sign(e.deltaY) * Math.PI / 12); }, { capture: true, passive: false });
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t, b = down.b, down_giz = down.giz;
  down = null;
  if (moved > 5 || dt > 700 || b !== 0 || gizmoDragging || gizmo.dragging || objDragging || objGizmo.dragging || down_giz) return;
  onClick(e);
});
// Focus distance as the blur works it out: depth straight ahead of the camera, not the length of the ray.
function focusDepth(hit) { return Math.max(0.3, +(-hit.point.clone().applyMatrix4(viewer.camera.matrixWorldInverse).z).toFixed(2)); }
// Pull focus over about a third of a second, as a lens would (at once if the system asks for less motion).
let focusAnim = 0;
function focusTo(d) {
  cancelAnimationFrame(focusAnim);
  const F = S.fx, from = F.focus, t0 = performance.now(), dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350;
  const step = () => {
    const k = dur ? Math.min(1, (performance.now() - t0) / dur) : 1, ease = 1 - (1 - k) ** 3;
    F.focus = +(from + (d - from) * ease).toFixed(2);
    viewer.bokeh.uniforms.focus.value = F.focus; viewer.requestRender();
    if (k < 1) focusAnim = requestAnimationFrame(step); else { viewer.applyFX(); persistSoon(); if (activeTab === 'effects') refresh(); }
  };
  step();
}
// A small ring where the click landed, so it is clear the focus moved there.
function focusRing(x, y) {
  const r = document.createElement('div'); r.className = 'focus-ring'; r.style.left = x + 'px'; r.style.top = y + 'px';
  stage.append(r); setTimeout(() => r.remove(), 700);
}
function onClick(e) {
  if (mode === 'measure' && !tour.playing && !walk.locked) { measure.click(viewer.pickSurface(e.clientX, e.clientY), e.clientX, e.clientY); return; }
  // Walk mode with depth of field on: a plain left click on a surface focuses there (not while the blaster is drawn,
  // whose left button fires).
  if (walk.active) { if (S.fx.dof && !walk.armed && !tour.playing) { const h = viewer.pick(e.clientX, e.clientY); if (h) { focusTo(focusDepth(h)); focusRing(e.clientX, e.clientY); } } return; }
  if (tour.playing) return;
  const hit = viewer.pick(e.clientX, e.clientY);
  if (mode === 'object') {
    const id = placingId, moving = !!props.placing?.item;
    props.hover(e.clientX, e.clientY); // a tap on a touch screen comes without a hover first
    props.commit().then((it) => {
      if (!it) { toast('Point at a floor or the ground to place it.'); return; }
      if (e.shiftKey && !moving) startPlacing(id); else setMode('orbit');
    });
    return;
  }
  if (mode === 'walkdrop') {
    dropHover(e.clientX, e.clientY); // a tap on a touch screen comes without a hover first
    if (!dropPoint) { toast('Point at a floor or the ground to start there.'); return; }
    const p = dropPoint.toArray(); setMode('orbit'); walk.enter(p); return;
  }
  if (mode === 'vehicle' || mode === 'figure') {
    const r = walk.damage.togglePick(hit, mode === 'vehicle' ? 'car' : 'figure');
    toast(r.msg);
    if (r.changed) persistSoon();
    setMode('orbit');
    return;
  }
  if (mode === 'place') {
    if (!hit) return;
    const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray() : null;
    hotspots.add(hit.point.toArray(), n);
    setMode('orbit'); showTab('tour');
    setTimeout(() => $('#hs-title')?.select(), 50);
    return;
  }
  if (mode === 'focus') {
    if (hit) { const d = focusDepth(hit); S.fx.focus = d; viewer.applyFX(); persistSoon(); toast(`Focus set to ${d.toFixed(2)} m.`); }
    setMode('orbit'); if (activeTab === 'effects') refresh(); return;
  }
  // A plain click pulls focus to whatever was clicked, the same as it already does in walk mode, without
  // having to reach for the Focus tool. It runs before anything below selects or opens something, so picking
  // a material to edit still focuses on it; and it does nothing unless depth of field is switched on.
  if (hit && S.fx.dof) { focusTo(focusDepth(hit)); focusRing(e.clientX, e.clientY); }
  const picked = hit ? props.itemOf(hit.object) : null;
  if (picked && activeTab !== 'materials') { props.select(picked); return; }
  const door = hit && activeTab !== 'materials' ? openings.of(hit) : null;
  if (door) {
    if (openPaneOpen()) { openSel = door; refresh(); return; } // setting it up - openPaneOpen names the pane itself
    if (openings.usable(door)) { if (props.selected) props.select(null); openings.toggle(door); return; }
  }
  if (activeTab === 'scene') { props.select(null); return; }
  if (props.selected) props.select(null);
  if (activeTab === 'materials') {
    matEd.pickAt(e.clientX, e.clientY);
    refresh();
    if (matEd.sel && app.classList.contains('no-panel')) togglePanel(true);
  } else if (activeTab !== 'tour' && hotspots.active >= 0) hotspots.deselect(); // click elsewhere closes the popup
}
// Double-click a surface: its material's name shows by it. In orbit the view also flies in towards it; in walk mode
// the view zooms in on it for a moment and then back.
function matNameOf(hit) {
  if (hit.object === viewer.groundMesh) return 'Ground';
  const m = Array.isArray(hit.object.material) ? hit.object.material[hit.face?.materialIndex ?? 0] : hit.object.material;
  return (m?.name || '').trim() || 'Unnamed material';
}
let matTag = null;
function showMatTag(hit) {
  matTag?.end(true);
  const el = document.createElement('div'); el.className = 'mat-tag'; el.setAttribute('role', 'status');
  const label = document.createElement('span'); label.textContent = matNameOf(hit); el.append(label);
  stage.append(el);
  const p = hit.point.clone(), v = new THREE.Vector3(), t0 = performance.now();
  let raf = 0, gone = false;
  const place = () => {
    v.copy(p).project(viewer.camera);
    const r = canvas.getBoundingClientRect(), off = v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05;
    el.style.left = (r.left + (v.x + 1) / 2 * r.width) + 'px'; el.style.top = (r.top + (1 - v.y) / 2 * r.height) + 'px';
    el.classList.toggle('off', off);
    if (performance.now() - t0 > 2800 && !gone) end();
    if (!gone) raf = requestAnimationFrame(place);
  };
  const end = (now) => { gone = true; cancelAnimationFrame(raf); if (matTag?.el === el) matTag = null; if (now) { el.remove(); return; } el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  matTag = { el, end };
  place(); requestAnimationFrame(() => el.classList.add('in'));
}
// Walk mode: a short zoom on the point by cropping the picture round it (the camera's view offset), so the avatar
// and the way it faces are left alone. Eases in, holds, eases back; moving, clicking or a key brings it back at once.
let peek = null;
function walkPeek(x, y) {
  const r = canvas.getBoundingClientRect(), W = r.width, H = r.height, Z = 2.5, w = W / Z, h = H / Z;
  const tx = THREE.MathUtils.clamp(x - r.left - w / 2, 0, W - w), ty = THREE.MathUtils.clamp(y - r.top - h / 2, 0, H - h);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (peek) cancelAnimationFrame(peek.raf);
  peek = { W, H, tx, ty, w, h, k: peek?.k || 0, aim: 1, until: performance.now() + 1900, last: performance.now(), raf: 0 };
  const P = peek;
  const step = () => {
    if (peek !== P) return;
    const now = performance.now(), dt = Math.min(0.1, (now - P.last) / 1000); P.last = now;
    if (now > P.until || !walk.active) P.aim = 0;
    P.k = calm ? P.aim : P.k + (P.aim - P.k) * (1 - Math.exp(-dt * 9));
    const cam = viewer.camera;
    if (P.aim === 0 && P.k < 0.003) { cam.clearViewOffset(); viewer.requestRender(); peek = null; return; }
    const k = P.k;
    cam.setViewOffset(P.W, P.H, P.tx * k, P.ty * k, P.W + (P.w - P.W) * k, P.H + (P.h - P.H) * k);
    viewer.requestRender();
    P.raf = requestAnimationFrame(step);
  };
  step();
}
const endPeek = () => { if (peek) peek.until = 0; };
addEventListener('keydown', (e) => { if (peek && !e.repeat) endPeek(); });
canvas.addEventListener('pointerdown', (e) => { if (peek && e.detail < 2) endPeek(); });
addEventListener('resize', () => { if (peek) { cancelAnimationFrame(peek.raf); peek = null; viewer.camera.clearViewOffset(); viewer.requestRender(); } });
canvas.addEventListener('dblclick', (e) => {
  if (tour.playing) return;
  if (walk.active) {
    if (walk.armed) return; // the left button fires
    const hit = viewer.pick(e.clientX, e.clientY);
    if (!hit) return;
    showMatTag(hit); walkPeek(e.clientX, e.clientY);
    return;
  }
  if (mode !== 'orbit') return;
  const hit = viewer.pick(e.clientX, e.clientY);
  if (!hit) return;
  showMatTag(hit);
  const p = hit.point, c = viewer.camera.position;
  const dir = c.clone().sub(p); const d = dir.length(); dir.normalize();
  const nd = Math.max(1.2, d * 0.6);
  viewer.flyTo({ pos: p.clone().addScaledVector(dir, nd).toArray(), target: p.toArray() }, 0.8);
});

// Walk mode starts with a drop: point at the ground and click where the avatar should stand.
// Enter starts from the current view instead; Esc or the Walk button again cancels.
function toggleWalk(here = false) {
  if (!walk.active && !viewer.model) { toast('Open a building model first.'); return; }
  if (walk.active) { walk.exit(); return; }
  if (mode === 'walkdrop' && !here) { setMode('orbit'); return; }
  tour.stop(); hotspots.deselect();
  if (here) { setMode('orbit'); walk.enter(); return; }
  closeMenus(); setMode('walkdrop');
  if (lastPointer) dropHover(lastPointer.x, lastPointer.y);
}
const dropGhost = (() => {
  const g = new THREE.Group(); g.name = 'walk-drop'; g.visible = false; g.renderOrder = 10;
  const mat = new THREE.MeshBasicMaterial({ color: 0x0071e3, transparent: true, opacity: 0.85, depthWrite: false });
  const soft = new THREE.MeshBasicMaterial({ color: 0x0071e3, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.42, 48), mat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.34, 48), soft); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.015;
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.1, 6, 16), new THREE.MeshBasicMaterial({ color: 0x0071e3, transparent: true, opacity: 0.35, depthWrite: false }));
  body.position.y = 0.2 + 0.55 + 0.02;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 16), mat); nose.rotation.x = -Math.PI / 2; nose.position.set(0, 0.03, -0.55);
  for (const m of [ring, disc, body, nose]) { m.raycast = () => {}; m.castShadow = m.receiveShadow = false; }
  g.add(disc, ring, body, nose); viewer.helpers.add(g);
  return g;
})();
let dropPoint = null;
function dropHover(x, y) {
  const hit = viewer.pick(x, y);
  const n = hit?.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
  const ok = !!hit && (!n || n.y > 0.55);
  dropPoint = ok ? hit.point.clone() : null;
  dropGhost.visible = ok;
  if (ok) {
    dropGhost.position.copy(hit.point);
    dropGhost.scale.setScalar(Math.max(1, hit.distance / 16)); // life size up close, still easy to see from afar
    const d = new THREE.Vector3(); viewer.camera.getWorldDirection(d);
    dropGhost.rotation.y = Math.atan2(-d.x, -d.z);
  }
  stage.classList.toggle('no-drop', !ok);
  viewer.requestRender();
}
walk.addEventListener('change', () => {
  if (activeTab === 'tour' && walk.avatarShown !== `${walk.avatarKind}:${!!walk.robots[walk.avatarKind]}`) { walk.avatarShown = `${walk.avatarKind}:${!!walk.robots[walk.avatarKind]}`; refresh(); }
  $('#walk-view').textContent = walk.thirdPerson ? 'First person' : 'Third person';
  $('#walk-hud').hidden = !walk.active;
  $('#btn-walk').setAttribute('aria-pressed', String(walk.active));
  syncNav(); // hidden while walking, and whenever there is nothing to step through
  if (activeTab === 'tour') refresh();
  if (!walk.active && walk.prevFocal) { S.cam.focal = walk.prevFocal; viewer.applyFocal(); }
});
$('#walk-exit').addEventListener('click', () => walk.exit());
// Help panel shows the walk shortcuts while walking; with the mouse released, the basics show in the middle.
const WALK_BASICS = 10000; // how long the keys stay up after walking starts
let walkBasicsAt = 0, walkBasicsT = 0;
function syncWalkHelp() {
  $('#help').classList.toggle('walk', walk.active);
  app.classList.toggle('walking', walk.active); app.classList.toggle('armed', !!walk.armed);
  if (walk.active && TOUCH.matches) closeMenus();
  // The keys stay up for the same ten seconds every time, whether or not the pointer is locked for steering:
  // they used to vanish the moment you started to move and come back when you let go, which read as a flicker.
  if (walk.active && !walkBasicsAt) walkBasicsAt = performance.now();
  if (!walk.active) walkBasicsAt = 0;
  const left = WALK_BASICS - (performance.now() - walkBasicsAt);
  const fresh = walk.active && left > 0;
  $('#walk-basics').hidden = !(fresh && !matchMedia('(pointer: coarse)').matches);
  clearTimeout(walkBasicsT); // one timer, however many times this runs
  if (fresh) walkBasicsT = setTimeout(syncWalkHelp, left + 50);
}
walk.addEventListener('change', syncWalkHelp);
walk.addEventListener('lock', syncWalkHelp);
// ---------- Ambient sound ----------
// Plays whenever a building is on screen (not on the loading screen, not while the tab is in the background).
// Browsers only allow sound after a click, tap or key press, so it starts with the first one: usually Enter.
function syncAmbient() {
  const on = S.fx.ambient !== false && !!viewer.model && loaderEl.classList.contains('done') && !document.hidden;
  walk.sound.setAmbient(on, S.fx.ambientVol ?? 0.6);
}
{
  const wake = () => { if (!walk.sound.muted && S.fx.ambient !== false) { walk.sound.ensure(); syncAmbient(); } };
  addEventListener('pointerdown', wake, true); addEventListener('keydown', wake, true);
  document.addEventListener('visibilitychange', syncAmbient);
  viewer.addEventListener('model', () => setTimeout(syncAmbient, 0));
  // Indoors or out, by where the camera is (checked twice a second, eased by the sound itself).
  let last = 0;
  viewer.addEventListener('frame', () => {
    const now = performance.now(); if (now - last < 500 || !walk.sound.ambOn) return; last = now;
    walk.sound.setAmbientInside(viewer.model && viewer.isInterior() ? 1 : 0);
  });
}
tour.addEventListener('change', () => syncNav());
syncNav();
// Driving: a prompt next to a car, then speed and keys while driving.
walk.addEventListener('drive', (e) => {
  const d = e.detail, hud = $('#drive-hud'), btn = $('#walk-drive');
  $('#walk-hud').classList.toggle('driving', d.driving);
  btn.hidden = !d.driving && !d.near; btn.textContent = d.driving ? (d.ride ? 'Get off' : 'Get out') : d.ride ? 'Ride' : 'Drive';
  $('#walk-horn').hidden = !d.driving;
  if (d.driving) {
    if (!hud.querySelector('.kmh') || hud.dataset.ride !== String(d.ride)) {
      hud.dataset.ride = String(d.ride);
      hud.innerHTML = d.ride ? `<span class="kmh"><span></span><small>km/h</small></span><span><kbd>W</kbd> <kbd>S</kbd> ride · <kbd>A</kbd> <kbd>D</kbd> steer · <kbd>Space</kbd> brake · <kbd>H</kbd> bell · <kbd>Q</kbd> view · <kbd>E</kbd> get off</span>`
        : `<span class="kmh"><span></span><small>km/h</small></span><span><kbd>W</kbd> <kbd>S</kbd> drive · <kbd>A</kbd> <kbd>D</kbd> steer · <kbd>Space</kbd> handbrake · <kbd>H</kbd> horn, tap for lamps · <kbd>Q</kbd> view · <kbd>E</kbd> get out</span>`;
    }
    hud.querySelector('.kmh span').textContent = d.kmh;
    hud.hidden = false;
  } else if (d.near) { hud.dataset.ride = ''; hud.innerHTML = `<span><kbd>E</kbd> ${d.ride ? 'Ride' : 'Drive'} the ${d.near}</span>`; hud.hidden = false; }
  else { hud.hidden = true; hud.innerHTML = ''; }
});
$('#walk-drive').addEventListener('click', () => walk.drive.toggle());
{ // Touch: hold Horn to sound it, tap it to work the headlamps - the same as the H key.
  const hb = $('#walk-horn');
  let at = 0;
  hb.addEventListener('pointerdown', (e) => { e.preventDefault(); hb.setPointerCapture(e.pointerId); at = performance.now(); walk.drive.honk(true); });
  for (const ev of ['pointerup', 'pointercancel']) hb.addEventListener(ev, (e) => {
    walk.drive.honk(false);
    if (e.type === 'pointerup' && at && performance.now() - at < 250) toast(walk.drive.toggleHeadlamps() ? 'Headlamps on.' : 'Headlamps off.');
    at = 0;
  });
}
// Repair, in the walk bar and the Damage section, appears once something is broken.
function syncRepair() {
  const D = walk.damage, b = $('#walk-repair'), pb = $('#dmg-repair');
  b.hidden = !D.count;
  $('#walk-dmg') && ($('#walk-dmg').hidden = !D.enabled);
  if (pb) { pb.disabled = !D.count; pb.querySelector('span').textContent = D.count ? 'Repair everything' : 'Nothing to repair'; }
}
walk.damage.addEventListener('change', syncRepair);
walk.people.addEventListener('change', () => { if (activeTab === 'tour') refresh(); });
$('#walk-repair').addEventListener('click', () => { walk.damage.repair(); toast('Everything repaired.'); });
syncRepair();
$('#walk-view').addEventListener('click', () => walk.setThirdPerson(!walk.thirdPerson));
$('#walk-jump').addEventListener('click', () => walk.jump());
{ // Fly: tap to flap, hold to keep climbing.
  const fb = $('#walk-fly');
  fb.addEventListener('pointerdown', (e) => { e.preventDefault(); fb.setPointerCapture(e.pointerId); walk.flap(); walk.keys.KeyF = true; });
  const stop = () => { walk.keys.KeyF = false; };
  fb.addEventListener('pointerup', stop); fb.addEventListener('pointercancel', stop);
}
$('#walk-spray').addEventListener('click', () => walk.sprayNow());
$('#walk-aim').addEventListener('click', () => { if (!walk.armed) walk.setArmed(true); walk.setAiming(!walk.aiming); $('#walk-aim').setAttribute('aria-pressed', String(walk.aiming)); });
function syncSoundBtn() {
  const on = !walk.sound.muted && walk.sound.vol > 0;
  const b = $('#walk-sound');
  if (b) { b.textContent = on ? 'Sound on' : 'Muted'; b.setAttribute('aria-pressed', String(on)); }
  const dock = $('#dock-mute');
  if (dock) {
    dock.innerHTML = icon(on ? 'volume' : 'mute');
    dock.setAttribute('aria-pressed', String(on));
    dock.title = on ? 'Mute' : 'Unmute';
    dock.setAttribute('aria-label', on ? 'Mute' : 'Unmute');
  }
}
function toggleMute() {
  walk.sound.setMuted(!walk.sound.muted); syncAmbient();
  if (!walk.sound.muted && walk.sound.vol === 0) walk.sound.setVolume(0.7);
  syncSoundBtn(); if (activeTab === 'tour') refresh();
}
$('#walk-sound').addEventListener('click', toggleMute);
$('#dock-mute')?.addEventListener('click', toggleMute);
syncSoundBtn();
function setBottomSheet(which) {
  // Only one bottom sheet: 'tod', 'settings', or null. Tour progress yields while a sheet is open.
  const todOn = which === 'tod', setOn = which === 'settings';
  app.classList.toggle('tod-open', todOn);
  app.classList.toggle('settings-open', setOn);
  $('#dock-tod')?.setAttribute('aria-expanded', String(todOn));
  $('#dock-settings')?.setAttribute('aria-expanded', String(setOn));
}
{
  const tod = $('#dock-tod'), set = $('#dock-settings');
  tod?.addEventListener('click', () => setBottomSheet(app.classList.contains('tod-open') ? null : 'tod'));
  set?.addEventListener('click', () => setBottomSheet(app.classList.contains('settings-open') ? null : 'settings'));
}
{
  const fb = $('#walk-fire');
  fb.addEventListener('pointerdown', (e) => { e.preventDefault(); fb.setPointerCapture(e.pointerId); if (!walk.armed) walk.setArmed(true); walk.trigger = true; });
  const stop = () => { walk.trigger = false; };
  fb.addEventListener('pointerup', stop); fb.addEventListener('pointercancel', stop); fb.addEventListener('lostpointercapture', stop);
}
$('#btn-walk').addEventListener('click', () => toggleWalk());
$('#btn-measure').addEventListener('click', () => setMode(mode === 'measure' ? 'orbit' : 'measure'));
$('#btn-shot').addEventListener('click', () => captureNow().then((ok) => ok && activeTab !== 'capture' && toast('Saved to Capture. Open the Capture tab to download it.')));
$('#btn-help').addEventListener('click', () => { const v = $('#help').hidden; $('#help').hidden = !v; $('#btn-help').setAttribute('aria-pressed', String(v)); });
function togglePanel(force) {
  const show = force ?? app.classList.contains('no-panel');
  app.classList.toggle('no-panel', !show);
  if (!show) levels.show(null); else if (activeTab === 'scene') refresh(); // level planes go with the pane
  if (show) setBottomSheet(null); // inspector sheet owns the bottom while open
  $('#btn-panel').setAttribute('aria-pressed', String(show));
  $('#btn-panel-m')?.setAttribute('aria-pressed', String(show));
}
$('#btn-panel').addEventListener('click', () => togglePanel());
$('#btn-home').addEventListener('click', () => viewer.fitView());
function togglePlan(force) {
  if (!viewer.model && !walk.active) { toast('Open a building model first.'); return; }
  // In walk mode the Floor plan button opens and closes the walking minimap; otherwise it pins the plan.
  if (walk.active) { minimap.setClosed(force === undefined ? minimap.shown : !force); return; }
  S.cam.plan = force ?? !S.cam.plan;
  minimap.setPinned(S.cam.plan);
  persistSoon();
}
$('#btn-plan').addEventListener('click', () => togglePlan());
setBtn('#minimap-close', 'x');
$('#minimap-close').addEventListener('click', (e) => { e.stopPropagation(); togglePlan(false); });
minimap.addEventListener('change', () => {
  $('#btn-plan').setAttribute('aria-pressed', String(minimap.shown));
});
// The logo: hide every control for a clean view; click again to bring them back.
// Three steps: 1 folds the menus and bars into small icons that open while you point at them,
// 2 hides everything but this icon, 3 brings the full interface back.
for (const [sel, ic] of [['#tabs', 'gear'], ['#sundial-hud', 'sun'], ['#minimap-box', 'plan'], ['.top-actions', 'eye']]) {
  const g = $(sel); g.classList.add('grp'); g.prepend(h('span', { class: 'mini', 'aria-hidden': 'true', html: icon(ic) }));
}
let uiStep = 0;
function setUiStep(step) {
  uiStep = ((step % 3) + 3) % 3;
  if (uiStep === 1 && (TOUCH.matches || innerWidth <= 680)) uiStep = 2;
  app.classList.toggle('ui-min', uiStep === 1);
  app.classList.toggle('ui-hidden', uiStep === 2);
  const b = $('#btn-ui');
  const what = uiStep === 2 ? 'Show interface' : (innerWidth <= 680 || TOUCH.matches ? 'Face north' : ['Shrink interface', 'Hide interface', 'Show interface'][uiStep]);
  b.title = what; b.setAttribute('aria-label', APP_NAME + ': ' + what.toLowerCase());
  const m = $('#btn-ui-m');
  if (m) { m.setAttribute('data-label', uiStep === 2 ? 'Show interface' : 'Hide interface'); m.title = m.getAttribute('data-label'); }
}
function faceNorth() {
  const t = viewer.controls.target, c = viewer.camera.position;
  const off = c.clone().sub(t); const flat = Math.hypot(off.x, off.z);
  const n = THREE.MathUtils.degToRad(S.sun.north);
  const north = new THREE.Vector3(-Math.sin(n), 0, -Math.cos(n));
  const pos = t.clone().addScaledVector(north, -flat); pos.y = c.y;
  viewer.flyTo({ pos: pos.toArray(), target: t.toArray() }, 0.9);
}
$('#btn-ui').addEventListener('click', () => {
  // Rocket tip is the north marker: tap faces north. If chrome is hidden, first tap brings it back.
  if (app.classList.contains('ui-hidden')) { setUiStep(0); return; }
  if (innerWidth <= 680 || TOUCH.matches) { faceNorth(); return; }
  setUiStep(uiStep + 1);
});
$('#btn-ui-m')?.addEventListener('click', () => setUiStep(app.classList.contains('ui-hidden') ? 0 : 2));
$('#btn-north')?.addEventListener('click', faceNorth);
setUiStep(0);
// Full screen takes the whole interface, not just the view. Fullscreen renders the chosen element and its
// descendants and nothing else, so asking for the stage alone left the top bar, the logo and the inspector
// outside the picture - there was no way to drive the thing once you were in it. The logo still collapses the
// interface for a clean view, which is the deliberate way to get one.
$('#btn-fs').addEventListener('click', () => { try { if (document.fullscreenElement) document.exitFullscreen(); else { const r = app.requestFullscreen?.(); r && r.catch && r.catch(() => toast('Fullscreen is not available here.')); } } catch (e) { toast('Fullscreen is not available here.'); } });
$('#hs-prev').addEventListener('click', () => hotspots.step(-1));
$('#hs-next').addEventListener('click', () => hotspots.step(1));
$('#tour-play').addEventListener('click', () => togglePlay());
// The stop button for auto-rotate: it stands where the tour's own controls stand, and only while turning.
const spinStop = $('#spin-stop');
if (spinStop) {
  spinStop.innerHTML = icon('stop') + '<span>Turning</span>';
  spinStop.addEventListener('click', () => { S.cam.autoRotate = false; viewer.applyFocal(); syncTourFX(); refresh(); syncSpinStop(); persistSoon(); });
}
function syncSpinStop() { const b = document.getElementById('spin-stop'); if (b) b.hidden = !S.cam.autoRotate || tour.playing; }
viewer.addEventListener('projection', () => refresh());
$('#compass').addEventListener('click', faceNorth);

// Joystick (touch walk)
{
  const joy = $('#joy'), knob = joy.querySelector('i'); let id = null;
  const set = (e) => { const r = joy.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } walk.joy.set(x, -y); knob.style.transform = `translate(${x * 33}px, ${y * 33}px)`; };
  joy.addEventListener('pointerdown', (e) => { id = e.pointerId; joy.setPointerCapture(id); set(e); });
  joy.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
  const end = () => { id = null; walk.joy.set(0, 0); knob.style.transform = ''; };
  joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);
}

// Closes the Inspector, Help panel and Hotspot card; says whether anything was open.
function closeMenus() {
  let any = false;
  if (!app.classList.contains('no-panel')) { togglePanel(false); any = true; }
  if (app.classList.contains('tod-open') || app.classList.contains('settings-open')) {
    setBottomSheet(null);
    any = true;
  }
  if (!$('#help').hidden) { $('#help').hidden = true; $('#btn-help').setAttribute('aria-pressed', 'false'); any = true; }
  if (!$('#hs-card').hidden) { hotspots.deselect(); any = true; }
  return any;
}
walk.addEventListener('change', () => { if (walk.active) closeMenus(); });

addEventListener('keydown', (e) => {
  // Esc in a slider, switch or dropdown still closes menus; in a text box it just leaves the box.
  if (e.key === 'Escape' && e.target.matches?.('input[type=range], input[type=checkbox], input[type=color], select, button')) e.target.blur();
  else if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === 'Escape') {
    if ($('#lightbox').open) return; // the dialog closes itself on Esc
    // First Esc releases a captured mouse (handled by the browser); the next closes any open menu; then it leaves walk mode.
    if ($('#quest').open) { closeQuest(); return; }
    if (walk.active && (walk.locked || performance.now() - (walk.unlockedAt || 0) < 400)) return;
    if (tour.playing) { tour.stop(); return; }
    if (mode === 'measure' && measure.cancelPending()) return; // first Esc drops a half-drawn dimension
    if (mode !== 'orbit') { setMode('orbit'); return; }
    if (props.selected) { props.select(null); return; }
    if (gizmo.object) { gizmo.detach(); viewer.requestRender(); refresh(); return; }
    if (closeMenus()) return;
    if (activeTab === 'materials' && matEd.sel) { matEd.select(null); refresh(); return; }
    if (walk.active) walk.exit();
    return;
  }
  if (walk.active) {
    if (k === 'v' || k === 'V') walk.exit();
    else if (k === 'm' || k === 'M') setMode(mode === 'measure' ? 'orbit' : 'measure');
    else if (k === 'Delete' && mode === 'measure') measure.clear();
    else if (k === 'Backspace' && mode === 'measure') measure.undo();
    return;
  }
  if (mode === 'walkdrop' && k === 'Enter') { toggleWalk(true); return; }
  if (mode === 'object' && (k === 'r' || k === 'R')) { props.rotate((e.shiftKey ? -1 : 1) * Math.PI / 12); return; }
  if (props.selected && mode === 'orbit') {
    if (k === 'Delete' || k === 'Backspace') { props.remove(props.selected); toast('Object removed.'); return; }
    if (k === 'r' || k === 'R') { props.turn(props.selected, (e.shiftKey ? -1 : 1) * Math.PI / 12); return; }
    if (k === '[' || k === ']') { props.resize(props.selected, props.selected.size * (k === ']' ? 1.1 : 1 / 1.1)); return; }
    if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); props.setLift(props.selected, props.selected.lift + (k === 'PageUp' ? 1 : -1) * (e.shiftKey ? 0.01 : 0.05)); return; }
  }
  if (k === ' ') { e.preventDefault(); togglePlay(); }
  else if (k === 'ArrowRight') hotspots.step(1);
  else if (k === 'ArrowLeft') hotspots.step(-1);
  else if (k === 'h' || k === 'H') { hotspots.setVisible(!hotspots.visible); if (activeTab === 'tour') refresh(); }
  else if (k === 'v' || k === 'V') toggleWalk();
  else if (k === 'm' || k === 'M') setMode(mode === 'measure' ? 'orbit' : 'measure');
  else if (k === 'n' || k === 'N') togglePlan();
  else if (k === 'p' || k === 'P') $('#btn-shot').click();
  else if (k === 'f' || k === 'F') viewer.fitView();
  else if (k === 'u' || k === 'U') $('#file-model').click();
  else if (k === 'Delete' && mode === 'measure') measure.clear();
  else if (k === 'Backspace' && mode === 'measure') measure.undo();
  else if ((k === 'd' || k === 'D') && measure.count) measure.setShown(!measure.shown);
  else if (/^[1-9]$/.test(k)) hotspots.select(+k - 1);
});

// ---------- HUD sync ----------
function syncHud() {
  const sky = S.env.mode === 'sky';
  $('#sundial-hud').hidden = !sky;
  $('#sd-range').value = S.sun.hour;
  $('#sd-time').textContent = fmt.time(S.sun.hour);
  $('#sd-date').textContent = fmt.day(S.sun.day);
  const dockTod = $('#dock-tod'); if (dockTod) dockTod.hidden = !sky;
  if (!sky && app.classList.contains('tod-open')) setBottomSheet(app.classList.contains('settings-open') ? 'settings' : null);
}
viewer.addEventListener('sun', (e) => {
  $('#sd-sun').textContent = `Sun ${Math.round(e.detail.el)}° · ${Math.round(e.detail.az)}°`;
  $('#sd-range').classList.toggle('night', e.detail.el <= 0); // the handle becomes a crescent moon
});
let readingT = 0; // the time bar's reading shows while the slider moves, and fades a moment after
$('#sd-range').addEventListener('input', (e) => {
  S.sun.hour = +e.target.value; $('#sd-time').textContent = fmt.time(S.sun.hour); sunChanged();
  $('#sundial-hud').classList.add('reading'); clearTimeout(readingT);
  readingT = setTimeout(() => $('#sundial-hud').classList.remove('reading'), 1400);
});
$('#sd-range').addEventListener('change', () => { if (activeTab === 'light') refresh(); persistSoon(); });
function syncNav() {
  const i = hotspots.active, n = hotspots.list.length;
  const el = $('#hs-now');
  el.innerHTML = '';
  // Just the count in the strip; the hotspot's own name is on its card.
  el.append(h('b', { text: n ? (i >= 0 ? `${i + 1}/${n}` : `${n}`) : '0' }));
  el.title = n ? (i >= 0 ? `Hotspot ${i + 1} of ${n}: ${hotspots.list[i].title}` : `${n} hotspots`) : 'No hotspots';
  // Nothing to step through or play: the bar stays out of the way.
  $('#nav-hud').hidden = walk.active || (!n && !(tour.keys?.length > 1) && !tour.playing);
}
const rose = $('#compass-rose'), rocket = document.querySelector('.brand .logo .mark'), fwd = new THREE.Vector3();
// Rocket nose sits ~14° above +X in the mark; −76° turns that tip to screen-up when the heading is north.
const ROCKET_N = -76;
viewer.addEventListener('frame', () => {
  viewer.camera.getWorldDirection(fwd);
  const thc = Math.atan2(fwd.x, -fwd.z), thn = -THREE.MathUtils.degToRad(S.sun.north);
  const deg = THREE.MathUtils.radToDeg(thn - thc);
  if (rose) rose.setAttribute('transform', `rotate(${deg.toFixed(1)} 22 22)`);
  if (rocket) rocket.style.transform = `rotate(${(deg + ROCKET_N).toFixed(1)}deg)`;
});
// Quests count what the app does, and the few things nothing fires an event for - ground covered on foot,
// walking into a creature, a car left standing - are read here, once a frame.
viewer.addEventListener('frame', (e) => { quests.update(e.detail?.dt || 0.016); });
viewer.addEventListener('sun', () => viewer.applyInteriorLights());

// The quest book opens from the walk bar, from J, and closes on Escape.
document.getElementById('walk-quests')?.addEventListener('click', () => toggleQuestBook());
document.getElementById('qb-close')?.addEventListener('click', () => toggleQuestBook(false));
addEventListener('keydown', (e) => {
  // The target of a key press is not always an element: on a page with nothing focused it is the document.
  const t = e.target;
  if (t instanceof Element && t.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
  if (e.key === 'j' || e.key === 'J') { e.preventDefault(); toggleQuestBook(); }
  else if (e.key === 'Escape' && !document.getElementById('quest-book')?.hidden) toggleQuestBook(false);
});
viewer.addEventListener('autoscale', (e) => toast(`Navigation was slow, so render resolution is now ${Math.round(e.detail * 100)}%. Raise it under Scene › System.`));

// ---------- Boot ----------
refresh(); syncHud(); syncNav();
const AUTOLOAD = (() => { const q = new URLSearchParams(location.search); return !q.has('blank') && !q.has('nodefault'); })();
if (AUTOLOAD) { loading.behind(true); globe.start(); loading.set('Downloading the building', 0.02); }
else { loading.set('Ready', 1); setTimeout(() => loading.hide(), 200); }
$('#empty-upload').addEventListener('click', () => $('#file-model').click());

// ---------- Performance readout (Scene tab) ----------
const gpuName = (() => { try { const gl = viewer.renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info'); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } catch (e) { return 'Unknown'; } })();
// The renderer already asks for the high-performance GPU; browsers on Windows ignore that hint, so warn
// when the context landed on integrated graphics and say how to switch.
{
  const dedicated = /NVIDIA|GeForce|Quadro|RTX|Radeon\s*(RX|Pro)|Arc\s*A|Apple/i.test(gpuName);
  const integrated = /Radeon\(TM\)\s*Graphics|Radeon Graphics|Vega \d|Intel|UHD|Iris|SwiftShader|llvmpipe|Microsoft Basic/i.test(gpuName);
  let dismissed = ssGet(storeKey('gpu-warn')) === gpuName;
  if (integrated && !dedicated && !dismissed) {
    $('#gpu-warn-name').textContent = gpuName.replace(/^ANGLE \(|\)$/g, '');
    $('#gpu-warn').hidden = false;
  }
  $('#gpu-warn-close').addEventListener('click', () => { $('#gpu-warn').hidden = true; ssSet(storeKey('gpu-warn'), gpuName); });
}
function updatePerf() {
  const el = document.getElementById('perf-readout'); if (!el) return;
  const st = viewer.stats || {}, pr = viewer.renderer.getPixelRatio();
  let glass = 0; viewer.model?.traverse((o) => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { if (m.transmission > 0) glass++; }); });
  const rows = [
    ['GPU', gpuName.replace(/^ANGLE \(|\)$/g, '')],
    ['Render size', `${Math.round(viewer.width * pr)} × ${Math.round(viewer.height * pr)} px (${pr.toFixed(2)}×)`],
    ['While moving', viewer.holdEffects
      ? `${Math.round((viewer.dyn?.scale ?? 1) * 100)}% resolution, every effect kept on`
      : `${Math.round((viewer.dyn?.scale ?? 1) * 100)}% resolution, no AO / bloom / SMAA`],
    ['Draw calls', st.calls != null ? `${st.calls} last frame (${st.mode})` : '—'],
    ['Triangles', st.tris != null ? big(st.tris) : '—'],
    ['Lights shaded', `${viewer.activeLights ?? viewer.lights.length} of ${viewer.lights.length} fittings + sun`],
    ['Refractive glass', glass ? `${glass} material${glass > 1 ? 's' : ''} (slow)` : 'none'],
  ];
  /* Measured per pass on this GPU, slowest first. One pass is timed per frame in rotation - they cannot be
     measured at the same time - so the figures fill in over a second or so and then settle. Chrome and Edge
     have the extension this needs; Safari does not, and Firefox needs it switched on. */
  const t = viewer.gpuTimer;
  if (t && t.available) {
    const pass = t.rows();
    if (pass.length) {
      rows.push(['GPU per pass', `${t.total().toFixed(2)} ms measured${viewer.motionMode ? ', moving' : ', still'}`]);
      for (const [name, ms] of pass) rows.push(['  ' + name, `${ms.toFixed(2)} ms`]);
    } else rows.push(['GPU per pass', 'measuring…']);
  } else if (t) rows.push(['GPU per pass', 'needs EXT_disjoint_timer_query_webgl2 (Chrome or Edge)']);

  el.replaceChildren(...rows.flatMap(([k, v]) => [h('span', { text: k, style: 'color:var(--faint)' }), h('span', { text: v, style: 'color:var(--text);font-family:var(--f-mono);font-size:11px;word-break:break-word' })]));
}
setInterval(() => { if (activeTab === 'scene') updatePerf(); }, 1000);

// ---------- FPS meter ----------
// The viewer only draws when something changes, so the meter counts frames actually rendered in the last second
// and shows "idle" when nothing is moving.
{
  const el = $('#fps'), n = $('#fps-n'), rf = $('#fps-rf'), stamps = [];
  let last = 0, worst = 0;
  /* The refinement readout, beside the frame rate.

     A still picture is drawn over and over with the sampling nudged and the results averaged, which is what
     takes the grain out of the shading and the stair-steps off the edges. It is also completely silent: it
     either happens or it does not, and when it does not - because a bird is flying, or a cat is breathing
     somewhere behind you - nothing on screen says so. This counts the samples as they gather and otherwise
     names what is holding it off. */
  const HELD = { moving: 'moving', live: 'live', saving: 'saving', animation: 'animation', sky: 'sky',
    autorotate: 'spinning', birds: 'birds', cats: 'cats', fire: 'fire', fly: 'flying', kiwi: 'kiwi',
    openings: 'a door', people: 'people', record: 'recording', tour: 'the tour', water: 'water', weather: 'weather' };
  const showRefine = () => {
    const why = viewer.accumWhy?.();
    if (why === 'off') { rf.textContent = ''; rf.className = ''; return; }
    if (why) { rf.textContent = '\u00b7 ' + (HELD[why] || why); rf.className = 'rf-held'; return; }
    const want = viewer.accumWant?.() || 0, got = Math.min(viewer.accum?.n ?? 0, want);
    if (!want) { rf.textContent = ''; rf.className = ''; return; }
    const done = got >= want;
    rf.textContent = done ? '\u00b7 refined' : '\u00b7 refine ' + got + '/' + want;
    rf.className = done ? 'rf-done' : '';
  };
  viewer.addEventListener('frame', () => {
    const t = performance.now();
    if (last && t - last < 500) worst = Math.max(worst, t - last);
    last = t; stamps.push(t);
  });
  setInterval(() => {
    const t = performance.now();
    while (stamps.length && t - stamps[0] > 1000) stamps.shift();
    const idle = !stamps.length || t - stamps[stamps.length - 1] > 400;
    if (idle) { n.textContent = '–'; el.className = 'fps idle'; worst = 0; showRefine(); return; }
    const span = Math.max(1, stamps[stamps.length - 1] - stamps[0]);
    const fps = stamps.length > 1 ? Math.round(((stamps.length - 1) * 1000) / span) : 0;
    n.textContent = fps;
    el.className = 'fps';
    worst = 0;
    showRefine();
  }, 250);
}

// ---------- Default model ----------
// With nothing else open, the demo building opens for everyone (add ?blank to the address to start empty).
{
  const DEFAULT = { url: './models/default.glb', project: './projects/demo-project.json', name: 'default.glb', site: { lat: -36.85, lon: 174.76, name: 'Auckland' },
    // The scene's own parked cars, kept as separate files so they can be driven: where each one stands.
    // People in the scene who give out quests (Tour › NPCs).
    npcs: [
      { key: 'Woman in heel', name: 'Mere, the agent', title: 'Show home tour', text: 'Kia ora! I\'m showing these three new homes this afternoon, but my buyers are running late.\n\nCould you walk through the middle house and check every room is ready? Start at the front door, go up both flights of stairs, and come back to me when you have seen the top floor.', accepted: false },
      { key: 'Girl wIth a doll', name: 'Aroha', title: 'The lost kiwi', text: 'Have you seen my kiwi? He wandered off when the cars came in.\n\nHe is small and brown and he pokes his beak in the grass. Please find him and bring him back past the letterboxes. You can put a Kiwi in the scene from Scene › Objects › Animals if he is hiding too well.', accepted: false },
      { key: 'Girl Gym', name: 'Tia', title: 'Race to the corner', text: 'I run this street every morning. Bet you can\'t beat my time!\n\nTake one of the parked cars, drive to the end of the road and back, and don\'t scrape the fences. Press E next to a car to get in.', accepted: false },
    ],
    objects: [{"a":"scene-tesla","p":[-41.304,5.658,49.025],"yaw":-1.0856},{"a":"scene-suv","p":[-39.153,5.519,52.986],"yaw":-1.0385},{"a":"scene-jeep","p":[-38.603,4.603,72.899],"yaw":-0.7837},{"a":"scene-ford","p":[-45.205,6.057,42.748],"yaw":-1.0873}] };
  const q = new URLSearchParams(location.search);
  if (!q.has('blank') && !q.has('nodefault')) {
    setTimeout(async () => {
      if (viewer.model) return; // something was opened (or dropped) already
      try {
        const buf = await fetchGLB(DEFAULT.url, (f) => loading.set('Downloading the building', 0.02 + f * 0.35));
        if (viewer.model) return;
        // Phones: model + site only (lite). Desktop: staged project, parked cars, NPCs.
        const boot = { site: DEFAULT.site };
        if (!viewer.isPhone) {
          boot.objects = DEFAULT.objects;
          boot.npcs = DEFAULT.npcs;
          if (!q.has('noproject') && DEFAULT.project) boot.project = DEFAULT.project;
        }
        await handleFiles([new File([buf], DEFAULT.name, { type: 'model/gltf-binary' })], boot);
      } catch (e) { console.warn('Default demo unavailable', e); globe.stop(); loading.hide(); }
    }, 0);
  }
}
