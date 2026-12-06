// Walk-mode sound with Web Audio: footsteps, jumps and landings use recorded steps on real surfaces (sfx/steps.mp3),
// kept dry; everything else is synthesised (blaster shots, impacts by surface,
// crouch / crawl servos, the blaster, the spray can, glass, explosions, fire). Sounds are placed in 3D around the
// camera; shots and impacts go through a room or open-air reverb.
import { storeKey, lsGet, lsSet } from './storage.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const KEY = storeKey('sound');
// Footsteps come from recordings: sfx/steps.mp3 holds four takes of one footfall on each surface below, in that
// order, one per 0.4 s slot (each starts at the heel strike and fades out before the slot ends).
const STEP_FILE = './sfx/steps.mp3', STEP_SLOT = 0.4, STEP_TAKES = 4;
const AMBIENT_FILE = './sfx/ambient.mp3', AMBIENT_FADE = 3;
const CRASH_FILE = './sfx/car_crash.mp3'; // a recorded crash for vehicles hitting things
const JUMP_FILE = './sfx/jump.mp3', LAND_FILE = './sfx/land.mp3'; // the walker taking off and landing
const STEP_SURF = ['hard', 'tile', 'wood', 'grass', 'gravel', 'soft', 'metal', 'water'];
const STEP_ALIAS = { glass: 'tile' };
// Level per surface (the takes are matched in loudness; soft floors and grass are quieter underfoot).
const STEP_LEVEL = { hard: 1, tile: 0.95, wood: 0.9, grass: 0.75, gravel: 0.9, soft: 0.55, metal: 0.8, water: 0.8 };

export class Sound {
  constructor() {
    let saved = null;
    try { const raw = lsGet(KEY); saved = raw === null ? null : JSON.parse(raw); } catch (e) { /* storage unavailable */ }
    this.vol = saved?.vol ?? 0.7;
    this.muted = !!saved?.muted;
    this.ctx = null;
    this.interior = 0;
    this.lp = null; // listener position (for distance delays)
  }
  save() { lsSet(KEY, JSON.stringify({ vol: this.vol, muted: this.muted })); }
  get on() { return !!this.ctx && !this.muted && this.vol > 0 && this.ctx.state === 'running'; }

  // Create (or resume) the audio context. Must be called from a click or key press.
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this.init(new AC({ latencyHint: 'interactive' })); } catch (e) { return null; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }
  init(ctx) {
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = 0.001; comp.release.value = 0.15;
    const makeup = ctx.createGain(); makeup.gain.value = 1.35;
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : this.vol;
    this.master.connect(comp); comp.connect(makeup); makeup.connect(ctx.destination);
    // Footsteps and vehicles share the ambient slider. The bed has its own gain on top of this.
    this.sceneBus = ctx.createGain(); this.sceneBus.gain.value = this.sceneLevel ?? 0.6;
    this.sceneBus.connect(this.master);
    // White noise source material, reused from random offsets.
    const n = ctx.sampleRate * 2, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    // Two reverbs: a short, dense room and a longer open-air tail with a slap-back echo. Crossfaded by location.
    this.verbIn = ctx.createGain();
    // Room: short and fairly bright. Open air: a darker rumble with a slap-back off the building.
    this.verbs = [this.ir(0.7, 3, 0, 5000), this.ir(1.4, 3.2, 0.09, 1600)].map((b) => {
      const c = ctx.createConvolver(); c.buffer = b; const g = ctx.createGain(); g.gain.value = 0;
      this.verbIn.connect(c); c.connect(g); g.connect(this.master); return g;
    });
    this.setInterior(this.interior, true);
    this.loadSteps();
    // Recordings; until one arrives (or if it cannot be had) the synthesised sound is used instead.
    const load = (url, key) => fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((b) => this.ctx.decodeAudioData(b)).then((buf) => { this[key] = buf; }).catch(() => {});
    load(CRASH_FILE, 'crashBuf'); load(JUMP_FILE, 'jumpBuf'); load(LAND_FILE, 'landBuf');
  }
  loadSteps() {
    if (this.stepBuf || this.stepLoading || !this.ctx) return;
    this.stepLoading = true;
    fetch(STEP_FILE)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))))
      .then((b) => new Promise((res, rej) => this.ctx.decodeAudioData(b, res, rej)))
      .then((buf) => { this.stepBuf = buf; })
      .catch(() => { /* not reachable: the synthesised steps are used instead */ })
      .finally(() => { this.stepLoading = false; });
  }
  // Footsteps and landings are close to the ears and dry: a touch of the room indoors, nothing outdoors.
  closeWet() { return 0.035 * this.interior; }
  // Impulse response: decaying noise, low-passed (fc) so the tail is darker than the dry sound, optional slap echo.
  ir(len, decay, slap, fc) {
    const ctx = this.ctx, sr = ctx.sampleRate, n = Math.floor(sr * len), b = ctx.createBuffer(2, n, sr);
    const a = Math.exp(-2 * Math.PI * fc / sr), norm = 0.5 * Math.sqrt((1 + a) / (1 - a));
    const s0 = slap ? Math.floor(sr * slap) : -1;
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let y = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        let x = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (t < 0.002 ? t / 0.002 : 1);
        if (s0 >= 0 && i >= s0 && i < s0 + 600) x += (Math.random() * 2 - 1) * 1.4 * (1 - (i - s0) / 600);
        y = (1 - a) * x + a * y; d[i] = y * norm;
      }
    }
    return b;
  }
  setInterior(k, now = false) {
    this.interior = k;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.verbs[0].gain.setTargetAtTime(k * 0.9, t, now ? 0.001 : 0.25);
    this.verbs[1].gain.setTargetAtTime((1 - k) * 0.5, t, now ? 0.001 : 0.25);
  }
  // ---------- Ambient bed ----------
  // The outdoor background of the building scene (sfx/ambient.mp3): a recording that loops for as long as the
  // scene is shown. Each pass fades into the next over a few seconds, so the join cannot be heard. Indoors it is
  // quieter and duller, as through walls and glass. It bypasses the reverbs.
  setAmbient(on, level = 0.5) {
    this.ambOn = on; this.ambLevel = level;
    if (!this.ctx) return;
    if (!this.ambOut) {
      const ctx = this.ctx;
      this.ambOut = ctx.createGain(); this.ambOut.gain.value = 0;
      this.ambLP = ctx.createBiquadFilter(); this.ambLP.type = 'lowpass'; this.ambLP.frequency.value = 18000; this.ambLP.Q.value = 0.4;
      this.ambLP.connect(this.ambOut); this.ambOut.connect(this.master);
    }
    if (on && !this.ambBuf && !this.ambLoading) {
      this.ambLoading = true;
      fetch(AMBIENT_FILE).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((b) => this.ctx.decodeAudioData(b)).then((buf) => { this.ambBuf = buf; this.setAmbient(this.ambOn, this.ambLevel); })
        .catch(() => { /* no ambience: everything else still works */ }).finally(() => { this.ambLoading = false; });
    }
    const t = this.ctx.currentTime, k = this.ambInside || 0;
    this.setSceneLevel(level);
    this.ambOut.gain.cancelScheduledValues(t);
    this.ambOut.gain.setTargetAtTime(on ? level * (1 - 0.55 * k) : 0, t, on ? 0.9 : 0.35);
    this.ambLP.frequency.setTargetAtTime(18000 * Math.pow(900 / 18000, k), t, 0.4);
    if (on && this.ambBuf && !this.ambTimer) this.ambPass();
    if (!on && this.ambTimer) { clearTimeout(this.ambTimer); this.ambTimer = 0; const live = this.ambLive || []; this.ambLive = []; setTimeout(() => live.forEach((n) => { try { n.stop(); } catch (e) { /* ended */ } }), 1500); }
  }
  // One pass of the recording, overlapping the previous one by AMBIENT_FADE seconds.
  ambPass() {
    const ctx = this.ctx, buf = this.ambBuf, X = AMBIENT_FADE, t = ctx.currentTime + 0.05, d = buf.duration;
    const src = ctx.createBufferSource(); src.buffer = buf;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + X);
    g.gain.setValueAtTime(1, t + d - X); g.gain.linearRampToValueAtTime(0, t + d);
    src.connect(g); g.connect(this.ambLP); src.start(t);
    (this.ambLive || (this.ambLive = [])).push(src);
    src.onended = () => { this.ambLive = (this.ambLive || []).filter((n) => n !== src); g.disconnect(); };
    this.ambTimer = setTimeout(() => { this.ambTimer = 0; if (this.ambOn && this.ctx.state === 'running') this.ambPass(); }, (d - X) * 1000);
  }
  // 0 outdoors … 1 indoors.
  setAmbientInside(k) { if (k === this.ambInside) return; this.ambInside = k; if (this.ctx && this.ambOut) this.setAmbient(this.ambOn, this.ambLevel); }
  // Footsteps and cars follow the ambient slider (0–1). The bed itself is quieter indoors on top of this.
  setSceneLevel(level) {
    this.sceneLevel = Math.max(0, Math.min(1, level));
    if (this.sceneBus && this.ctx) this.sceneBus.gain.setTargetAtTime(this.sceneLevel, this.ctx.currentTime, 0.05);
  }

  setVolume(v) { this.vol = v; if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.02); this.save(); }
  setMuted(m) { this.muted = m; if (m) this.ctx?.suspend?.().catch(() => {}); else this.ensure(); if (!m && this.ambOn && this.ctx && !this.ambTimer && this.ambBuf) { (this.ambLive || []).forEach((n) => { try { n.stop(); } catch (e) { /* ended */ } }); this.ambLive = []; this.ambPass(); } if (this.master) this.master.gain.setTargetAtTime(m ? 0 : this.vol, this.ctx.currentTime, 0.02); this.save(); }

  // Ears follow the camera.
  listen(cam) {
    if (!this.on) return;
    const L = this.ctx.listener, p = cam.position, t = this.ctx.currentTime;
    const f = { x: 0, y: 0, z: -1 }, u = { x: 0, y: 1, z: 0 };
    const e = cam.matrixWorld.elements; // columns: x axis, y axis, z axis
    u.x = e[4]; u.y = e[5]; u.z = e[6]; f.x = -e[8]; f.y = -e[9]; f.z = -e[10];
    if (L.positionX) {
      L.positionX.setValueAtTime(p.x, t); L.positionY.setValueAtTime(p.y, t); L.positionZ.setValueAtTime(p.z, t);
      L.forwardX.setValueAtTime(f.x, t); L.forwardY.setValueAtTime(f.y, t); L.forwardZ.setValueAtTime(f.z, t);
      L.upX.setValueAtTime(u.x, t); L.upY.setValueAtTime(u.y, t); L.upZ.setValueAtTime(u.z, t);
    } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z); }
    this.lp = { x: p.x, y: p.y, z: p.z };
  }
  // A voice: input → (3D panner) → dry to master + send to reverb.
  voice(at, wet = 0.25, gain = 1, bus = null) {
    const ctx = this.ctx, inp = ctx.createGain(); inp.gain.value = gain;
    let out = inp;
    if (at) {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 3; p.rolloffFactor = 1; p.maxDistance = 400;
      if (p.positionX) { p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z; } else p.setPosition(at.x, at.y, at.z);
      inp.connect(p); out = p;
    }
    out.connect(bus || this.master);
    if (wet > 0) { const s = ctx.createGain(); s.gain.value = wet; out.connect(s); s.connect(this.verbIn); }
    return inp;
  }
  delayFor(at) { if (!at || !this.lp) return 0; const dx = at.x - this.lp.x, dy = at.y - this.lp.y, dz = at.z - this.lp.z; return Math.min(0.6, Math.sqrt(dx * dx + dy * dy + dz * dz) / 343); }

  // ---------- Building blocks ----------
  noise(dest, t, { type = 'bandpass', f = 1000, q = 0.8, attack = 0.002, decay = 0.1, hold = 0, gain = 0.5, f2 } = {}) {
    const ctx = this.ctx, src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.setValueAtTime(f, t); flt.Q.value = q;
    if (f2) flt.frequency.exponentialRampToValueAtTime(f2, t + attack + hold + decay);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.setValueAtTime(gain, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + decay);
    src.connect(flt); flt.connect(g); g.connect(dest);
    src.start(t, rnd(0, 1.5)); src.stop(t + attack + hold + decay + 0.05);
  }
  tone(dest, t, { type = 'sine', f0 = 440, f1, dur = 0.1, gain = 0.3, attack = 0.002, lp } = {}) {
    const ctx = this.ctx, o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let n = o;
    if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; o.connect(f); n = f; }
    n.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // ---------- Sounds ----------
  shot(at) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005, v = this.voice(at, 0.45, 1.7), k = rnd(0.94, 1.06);
    this.noise(v, t, { type: 'highpass', f: 1400 * k, q: 0.5, decay: 0.085, gain: 0.85 }); // supersonic crack
    this.noise(v, t, { type: 'lowpass', f: 2200 * k, f2: 500, q: 0.7, attack: 0.001, decay: 0.26, gain: 0.75 }); // muzzle blast
    this.tone(v, t, { f0: 150 * k, f1: 42, dur: 0.17, gain: 0.95 }); // chest thump
    this.tone(v, t, { type: 'sawtooth', f0: 2100 * k, f1: 260, dur: 0.07, gain: 0.09, lp: 4000 }); // the blaster's electric edge
    this.tone(v, t + 0.035, { type: 'square', f0: 1300 * k, dur: 0.025, gain: 0.05, lp: 3000 }); // action
  }
  impact(at, kind) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005 + this.delayFor(at), v = this.voice(at, 0.3, 2.2);
    if (kind === 'glass') {
      this.noise(v, t, { type: 'highpass', f: 3500, decay: 0.14, gain: 0.35 });
      for (let i = 0; i < 6; i++) this.tone(v, t + rnd(0, 0.16), { type: 'sine', f0: rnd(2600, 6800), dur: rnd(0.08, 0.22), gain: rnd(0.04, 0.09) });
    } else if (kind === 'metal') {
      this.noise(v, t, { type: 'bandpass', f: 3200, q: 2, decay: 0.04, gain: 0.5 });
      this.tone(v, t, { type: 'triangle', f0: rnd(2600, 3400), dur: 0.35, gain: 0.08 });
      if (Math.random() < 0.6) this.tone(v, t + 0.01, { type: 'sine', f0: rnd(2600, 3200), f1: rnd(900, 1300), dur: rnd(0.25, 0.4), gain: 0.07 }); // ricochet
    } else if (kind === 'car') {
      // A round through a body panel: a sharp tick and the hollow ring of the panel.
      this.noise(v, t, { type: 'bandpass', f: 2400, q: 1.4, decay: 0.05, gain: 0.55 });
      this.tone(v, t, { type: 'triangle', f0: rnd(380, 520), f1: rnd(240, 320), dur: 0.18, gain: 0.24 });
      this.tone(v, t, { type: 'sine', f0: rnd(1700, 2300), dur: 0.12, gain: 0.05 });
    } else if (kind === 'figure') {
      // A round into a figure: a dull, dry knock, like plaster or resin.
      this.noise(v, t, { type: 'bandpass', f: 1300, q: 0.9, decay: 0.05, gain: 0.5 });
      this.tone(v, t, { f0: rnd(210, 260), f1: 90, dur: 0.08, gain: 0.3 });
    } else if (kind === 'soft') {
      this.noise(v, t, { type: 'lowpass', f: 900, decay: 0.07, gain: 0.45 });
    } else {
      this.noise(v, t, { type: 'bandpass', f: kind === 'wood' ? 900 : 2200, q: 1, decay: 0.06, gain: 0.55 });
      this.tone(v, t, { f0: kind === 'wood' ? 260 : 180, f1: 70, dur: 0.07, gain: 0.25 });
      this.noise(v, t + 0.02, { type: 'highpass', f: 2500, attack: 0.01, decay: 0.25, gain: 0.07 }); // dust and grit falling
    }
  }
  // One recorded footfall on a surface (a random take, never the one used last there), at a rate and length.
  stepSample(dest, t, { surface = 'hard', rate = 1, gain = 1, len = 0.36 } = {}) {
    const ctx = this.ctx, src = ctx.createBufferSource(); src.buffer = this.stepBuf; src.playbackRate.value = rate;
    const sf = STEP_ALIAS[surface] || surface, si = Math.max(0, STEP_SURF.indexOf(sf));
    const last = (this.lastTake ||= {});
    let k; do k = Math.floor(Math.random() * STEP_TAKES); while (k === last[sf]);
    last[sf] = k;
    const dur = len / rate, g = ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.setValueAtTime(gain, t + dur * 0.7); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    src.connect(g); g.connect(dest);
    src.start(t, (si * STEP_TAKES + k) * STEP_SLOT, len); src.stop(t + dur + 0.02);
  }
  stepLevel(surface) { return STEP_LEVEL[STEP_ALIAS[surface] || surface] ?? 1; }
  // gait: 'crawl' | 'crouch' | 'walk' | 'run'
  step(at, surface = 'hard', gait = 'walk', side = 0) {
    if (!this.on) return;
    this.lastSurface = surface;
    const t = this.ctx.currentTime + 0.002, k = rnd(0.95, 1.05) * (side ? 1.02 : 0.98);
    if (this.stepBuf && gait !== 'crawl') {
      // Walking plays the take as recorded; running a little brighter and harder, cut shorter; creeping soft.
      const v = this.voice(at, this.closeWet(), 0.55, this.sceneBus);
      const G = { run: [rnd(1.0, 1.06), 1.25, 0.26], walk: [rnd(0.95, 1.02), 0.8, 0.36], crouch: [rnd(0.9, 0.96), 0.4, 0.3] }[gait] || [1, 0.8, 0.36];
      let dest = v;
      if (gait === 'crouch') { const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; lp.connect(v); dest = lp; }
      this.stepSample(dest, t, { surface, rate: G[0], gain: G[1] * this.stepLevel(surface) * rnd(0.85, 1.1), len: G[2] });
      return;
    }
    // Synthesised steps (crawling, or until the recording has loaded).
    const lvl = 1.4 * ({ crawl: 0.3, crouch: 0.42, walk: 0.62, run: 0.95 }[gait] || 0.6);
    const v = this.voice(at, this.closeWet(), lvl, this.sceneBus);
    if (gait === 'crawl') {
      this.noise(v, t, { type: 'bandpass', f: 1200 * k, q: 0.5, attack: 0.03, decay: 0.16, gain: 0.25 }); // scuff
      this.tone(v, t, { f0: 140, f1: 70, dur: 0.06, gain: 0.12 });
      return;
    }
    switch (surface) {
      case 'grass': this.noise(v, t, { type: 'bandpass', f: 2400 * k, q: 0.4, attack: 0.012, decay: 0.13, gain: 0.16 }); this.noise(v, t + 0.04, { type: 'highpass', f: 3500, attack: 0.01, decay: 0.08, gain: 0.06 }); break;
      case 'gravel': for (let i = 0; i < 5; i++) this.noise(v, t + i * 0.018, { type: 'bandpass', f: rnd(1800, 4200), q: 2, decay: 0.03, gain: 0.16 }); break;
      case 'soft': this.noise(v, t, { type: 'lowpass', f: 600 * k, attack: 0.006, decay: 0.07, gain: 0.35 }); break;
      case 'wood': this.noise(v, t, { type: 'bandpass', f: 700 * k, q: 1.1, decay: 0.07, gain: 0.45 }); this.tone(v, t, { f0: 120 * k, f1: 70, dur: 0.09, gain: 0.35 }); break;
      case 'metal': this.noise(v, t, { type: 'bandpass', f: 2600 * k, q: 1.5, decay: 0.04, gain: 0.4 }); this.tone(v, t, { type: 'triangle', f0: 880 * k, dur: 0.18, gain: 0.07 }); break;
      case 'water': this.noise(v, t, { type: 'bandpass', f: 1400 * k, f2: 600, q: 0.6, attack: 0.01, decay: 0.22, gain: 0.4 }); break;
      default: this.noise(v, t, { type: 'bandpass', f: 1900 * k, q: 0.9, decay: 0.05, gain: 0.45 }); this.tone(v, t, { f0: 95 * k, f1: 55, dur: 0.06, gain: 0.25 });
    }
  }
  // One recording through a voice at the walker: gain, and a playback rate a touch different each time.
  playBuf(buf, v, t, rate) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate; s.connect(v); s.start(t); }
  land(at, k, surface) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.002;
    if (this.landBuf) { this.playBuf(this.landBuf, this.voice(at, this.closeWet(), 0.35 + 0.75 * Math.min(1, k), this.sceneBus), t, rnd(0.95, 1.04) - 0.05 * k); return; }
    if (this.stepBuf) {
      // Both feet, a moment apart, heavier and lower than a step, with a little body thud underneath.
      const v = this.voice(at, this.closeWet(), 0.6 * Math.min(1.3, 0.5 + k), this.sceneBus), level = this.stepLevel(surface);
      this.stepSample(v, t, { surface, rate: rnd(0.86, 0.92), gain: level, len: 0.3 });
      this.stepSample(v, t + rnd(0.018, 0.035), { surface, rate: rnd(0.86, 0.92), gain: 0.8 * level, len: 0.3 });
      this.tone(v, t, { f0: 95, f1: 40, dur: 0.16, gain: 0.6 * k });
      return;
    }
    const v = this.voice(at, this.closeWet(), 2.2 * Math.min(1, 0.35 + k), this.sceneBus);
    this.tone(v, t, { f0: 110, f1: 38, dur: 0.22, gain: 0.7 });
    this.noise(v, t, { type: surface === 'grass' ? 'bandpass' : 'lowpass', f: surface === 'grass' ? 2000 : 1500, q: 0.5, decay: 0.12, gain: 0.45 });
  }
  jump(at) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.002;
    if (this.jumpBuf) { this.playBuf(this.jumpBuf, this.voice(at, this.closeWet(), 0.7, this.sceneBus), t, rnd(0.96, 1.05)); return; }
    const v = this.voice(at, this.closeWet(), 3.5, this.sceneBus);
    if (this.stepBuf) this.stepSample(v, t, { surface: this.lastSurface || 'hard', rate: rnd(1.02, 1.08), gain: 0.07, len: 0.12 }); // pushing off
    else this.noise(v, t, { type: 'bandpass', f: 1600, q: 0.6, decay: 0.05, gain: 0.25 });
    this.tone(v, t, { type: 'sawtooth', f0: 180, f1: 520, dur: 0.14, gain: 0.05, lp: 1800 });
  }
  // Getting down (crouch / crawl) or back up: servo whine and a body shuffle.
  stance(at, down, big = false) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.002, v = this.voice(at, 0.1, big ? 2 : 1.6);
    this.tone(v, t, { type: 'sawtooth', f0: down ? 420 : 260, f1: down ? 220 : 430, dur: big ? 0.35 : 0.18, gain: 0.05, lp: 1500 });
    this.noise(v, t + (big ? 0.12 : 0.04), { type: 'lowpass', f: 900, attack: 0.02, decay: big ? 0.18 : 0.08, gain: big ? 0.4 : 0.2 });
  }
  draw(on) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.002, v = this.voice(null, 0.12, 0.5);
    const click = (dt, f) => { this.noise(v, t + dt, { type: 'highpass', f: 3000, decay: 0.018, gain: 0.5 }); this.tone(v, t + dt, { type: 'triangle', f0: f, dur: 0.04, gain: 0.12 }); };
    click(0, 1700); click(on ? 0.11 : 0.07, 2300);
    this.tone(v, t + (on ? 0.12 : 0), { type: 'sine', f0: on ? 380 : 1300, f1: on ? 1400 : 300, dur: 0.28, gain: 0.07 }); // power up / down
  }
  // Raising the blaster to aim, or lowering it.
  aim(on) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.002, v = this.voice(null, 0.05, 0.6);
    this.noise(v, t, { type: 'bandpass', f: on ? 1500 : 1100, q: 0.7, attack: 0.02, decay: 0.08, gain: 0.25 });
    this.tone(v, t + (on ? 0.07 : 0.02), { type: 'triangle', f0: on ? 2100 : 1700, dur: 0.03, gain: 0.06 });
  }
  spray(at) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.002, v = this.voice(at, 0.12, 0.85);
    for (let i = 0; i < 3; i++) { const dt = i * 0.075; this.tone(v, t + dt, { type: 'triangle', f0: rnd(2300, 2800), dur: 0.035, gain: 0.08 }); this.noise(v, t + dt, { type: 'bandpass', f: 3500, q: 3, decay: 0.02, gain: 0.25 }); } // can rattle
    this.noise(v, t + 0.26, { type: 'bandpass', f: 6200, q: 0.6, attack: 0.03, hold: 0.42, decay: 0.16, gain: 0.32 }); // psssht
    this.noise(v, t + 0.26, { type: 'highpass', f: 9000, attack: 0.03, hold: 0.42, decay: 0.12, gain: 0.1 });
  }

  // A wing beat: air pushed down (a soft low whump) with a feathery rush on the downstroke. fromGround: take-off.
  flap(at, fromGround = false) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.01, v = this.voice(at, this.closeWet() + 0.05, fromGround ? 1.3 : 1.0);
    this.noise(v, t, { type: 'bandpass', f: 380, f2: 1100, q: 0.6, attack: 0.05, decay: 0.12, gain: 0.3 }); // the wings lift
    this.noise(v, t + 0.16, { type: 'bandpass', f: 1300, f2: 300, q: 0.7, attack: 0.03, decay: 0.24, gain: 0.55 }); // the stroke
    this.tone(v, t + 0.17, { f0: 95, f1: 55, dur: 0.16, gain: 0.35 });
    this.noise(v, t + 0.17, { type: 'highpass', f: 4500, attack: 0.02, decay: 0.15, gain: 0.06 }); // membrane shimmer
  }

  // ---------- Damage ----------
  // A pane giving way: the burst, a body thump, a shower of tinkles and the shards landing. size 0–1.
  shatter(at, size = 0.5) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005 + this.delayFor(at), v = this.voice(at, 0.4, 2.4);
    this.noise(v, t, { type: 'highpass', f: 2600, attack: 0.001, decay: 0.3 + size * 0.35, gain: 0.6 });
    this.noise(v, t, { type: 'bandpass', f: 1300, q: 0.8, decay: 0.12, gain: 0.45 });
    this.tone(v, t, { f0: 170, f1: 60, dur: 0.12, gain: 0.3 });
    const n = 14 + Math.round(size * 16);
    for (let i = 0; i < n; i++) this.tone(v, t + rnd(0, 0.45), { type: 'sine', f0: rnd(2300, 7600), dur: rnd(0.05, 0.2), gain: rnd(0.03, 0.08) });
    for (let i = 0; i < 6 + Math.round(size * 8); i++) {
      const d = rnd(0.35, 1.0);
      this.noise(v, t + d, { type: 'bandpass', f: rnd(3000, 6500), q: 3, decay: 0.03, gain: rnd(0.08, 0.18) });
      this.tone(v, t + d, { type: 'sine', f0: rnd(3000, 6800), dur: rnd(0.04, 0.12), gain: 0.04 });
    }
  }
  // A figure breaking apart: a dry crack, a body thump, then pieces clattering down. size 0–1.
  burst(at, size = 0.6) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005 + this.delayFor(at), v = this.voice(at, 0.3, 2.2);
    this.noise(v, t, { type: 'highpass', f: 1800, attack: 0.001, decay: 0.12, gain: 0.55 });
    this.noise(v, t, { type: 'bandpass', f: 900, q: 0.7, decay: 0.22, gain: 0.5 });
    this.tone(v, t, { f0: 130, f1: 50, dur: 0.18, gain: 0.45 + 0.3 * size });
    this.noise(v, t + 0.02, { type: 'lowpass', f: 1200, attack: 0.02, decay: 0.6, gain: 0.12 }); // dust settling
    for (let i = 0; i < 8 + Math.round(size * 8); i++) {
      const d = rnd(0.35, 1.2);
      this.noise(v, t + d, { type: 'bandpass', f: rnd(900, 2600), q: 2, decay: rnd(0.02, 0.05), gain: rnd(0.08, 0.2) });
      if (Math.random() < 0.4) this.tone(v, t + d, { f0: rnd(160, 320), f1: 90, dur: 0.05, gain: 0.08 });
    }
  }
  // A vehicle blowing up: sub-bass boom, the blast, a long rumble, then metal and glass raining down.
  explode(at) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005 + this.delayFor(at), v = this.voice(at, 0.65, 3.4);
    this.tone(v, t, { f0: 95, f1: 26, dur: 1.5, gain: 1.0, attack: 0.004 });
    this.noise(v, t, { type: 'lowpass', f: 2200, f2: 110, q: 0.5, attack: 0.002, decay: 1.7, gain: 1.0 });
    this.noise(v, t, { type: 'highpass', f: 1500, decay: 0.22, gain: 0.55 });
    this.noise(v, t + 0.05, { type: 'bandpass', f: 380, q: 0.6, attack: 0.06, hold: 0.35, decay: 2.4, gain: 0.4 });
    for (let i = 0; i < 8; i++) {
      const d = rnd(0.45, 1.8);
      this.noise(v, t + d, { type: 'bandpass', f: rnd(1400, 3600), q: 2, decay: 0.05, gain: rnd(0.15, 0.3) });
      this.tone(v, t + d, { type: 'triangle', f0: rnd(450, 1400), dur: rnd(0.12, 0.3), gain: 0.08 });
    }
    for (let i = 0; i < 12; i++) this.tone(v, t + rnd(0.15, 1.0), { type: 'sine', f0: rnd(2800, 7000), dur: rnd(0.05, 0.14), gain: 0.04 });
  }
  // Thunder from a strike dist metres away, k 0-1 how strong: it arrives at the speed of sound as a long low
  // rumble rolling in and out (no crack). Not placed (it comes from all round).
  thunder(dist, k = 1) {
    if (!this.ctx) this.ensure?.();
    const ctx = this.ctx; if (!ctx || this.muted) return;
    const t0 = ctx.currentTime + Math.min(7, dist / 343), near = Math.max(0, 1 - dist / 900);
    const v = this.voice(null, 0.35, (0.5 + 0.7 * near) * k);
    const burst = (t, f, attack, hold, decay, gain, type = 'lowpass') => {
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
      const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.value = f; flt.Q.value = 0.7;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack);
      g.gain.setValueAtTime(gain, t + attack + hold); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + decay);
      src.connect(flt); flt.connect(g); g.connect(v); src.start(t, rnd(0, 1.9)); src.stop(t + attack + hold + decay + 0.1);
    };
    const n = 3 + Math.floor(rnd(0, 3));
    for (let i = 0; i < n; i++) burst(t0 + rnd(0, 0.4) + i * rnd(0.3, 0.9), rnd(70, 200 + 250 * near), rnd(0.08, 0.5), rnd(0.2, 1.0), rnd(1.4, 3.8), rnd(0.35, 0.8));
  }
  // A vehicle hitting another, a wall or the ground. k 0–1.
  crash(at, k = 0.5) {
    if (!this.on) return;
    const t = this.ctx.currentTime + 0.005 + this.delayFor(at);
    if (this.crashBuf) {
      // The recording, louder and a shade lower for a harder blow, and never quite the same twice.
      const v = this.voice(at, 0.3, 0.25 + 1.1 * k, this.sceneBus), src = this.ctx.createBufferSource();
      src.buffer = this.crashBuf; src.playbackRate.value = rnd(0.94, 1.05) - 0.08 * k;
      src.connect(v); src.start(t);
      return;
    }
    const v = this.voice(at, 0.4, 1.4 + 2 * k, this.sceneBus);
    this.tone(v, t, { f0: 85, f1: 38, dur: 0.35, gain: 0.8 });
    this.noise(v, t, { type: 'bandpass', f: 900, q: 0.7, decay: 0.3, gain: 0.6 });
    for (let i = 0; i < 4; i++) this.tone(v, t + rnd(0, 0.12), { type: 'triangle', f0: rnd(300, 900), dur: rnd(0.15, 0.35), gain: 0.07 });
    this.noise(v, t + 0.02, { type: 'highpass', f: 2600, attack: 0.01, decay: 0.35, gain: 0.12 }); // scrape and grit
  }
  // A fire that keeps burning: a low roar and crackle, placed in 3D. Returns { set(level 0–1, pos), stop() }.
  fireLoop(at) {
    if (!this.ctx) return null;
    const ctx = this.ctx, t = ctx.currentTime;
    if (!this.crackle) {
      const n = ctx.sampleRate * 3, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.02;
      for (let k = 0; k < 170; k++) {
        const s = Math.floor(Math.random() * n), a = rnd(0.2, 1) * (Math.random() < 0.5 ? -1 : 1), len = Math.floor(rnd(30, 320));
        for (let i = 0; i < len && s + i < n; i++) d[s + i] += a * Math.exp(-i / (len * 0.25)) * (Math.random() * 2 - 1);
      }
      this.crackle = b;
    }
    const out = ctx.createGain(); out.gain.value = 0;
    const p = ctx.createPanner();
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 4; p.rolloffFactor = 1; p.maxDistance = 400;
    const setPos = (q, tt) => { if (p.positionX) { p.positionX.setTargetAtTime(q.x, tt, 0.05); p.positionY.setTargetAtTime(q.y, tt, 0.05); p.positionZ.setTargetAtTime(q.z, tt, 0.05); } else p.setPosition(q.x, q.y, q.z); };
    if (at) { if (p.positionX) { p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z; } else p.setPosition(at.x, at.y, at.z); }
    out.connect(p); p.connect(this.master);
    const send = ctx.createGain(); send.gain.value = 0.3; p.connect(send); send.connect(this.verbIn);
    const roar = ctx.createBufferSource(); roar.buffer = this.noiseBuf; roar.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const g1 = ctx.createGain(); g1.gain.value = 1.1; roar.connect(lp); lp.connect(g1); g1.connect(out);
    const cr = ctx.createBufferSource(); cr.buffer = this.crackle; cr.loop = true;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1100;
    const g2 = ctx.createGain(); g2.gain.value = 0.9; cr.connect(hp); hp.connect(g2); g2.connect(out);
    roar.start(t, rnd(0, 1.5)); cr.start(t, rnd(0, 2.5));
    let stopped = false;
    return {
      set: (k, q) => { if (stopped) return; const tt = ctx.currentTime; out.gain.setTargetAtTime(Math.max(0, k) * 1.2, tt, 0.25); if (q) setPos(q, tt); },
      stop: () => {
        if (stopped) return; stopped = true;
        const tt = ctx.currentTime; out.gain.setTargetAtTime(0, tt, 0.15);
        try { roar.stop(tt + 0.8); cr.stop(tt + 0.8); } catch (e) { /* already stopped */ }
        setTimeout(() => { try { p.disconnect(); send.disconnect(); } catch (e) { /* gone */ } }, 1200);
      },
    };
  }
}

// A car engine that keeps running while you drive: a rough sawtooth and a sub-octave square at the firing
// frequency (idle about 28 Hz, red line about 220 Hz) through a low-pass that opens with revs and load, a little
// intake noise, and tyre squeal when skidding. Returns { set({ rpm, load, skid } 0–1, pos), stop() }.
Sound.prototype.engineLoop = function (at) {
  if (!this.ctx) return null;
  const ctx = this.ctx, t = ctx.currentTime;
  const out = ctx.createGain(); out.gain.value = 0;
  const p = ctx.createPanner();
  p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 4; p.rolloffFactor = 1; p.maxDistance = 400;
  const setPos = (q, tt) => { if (p.positionX) { p.positionX.setTargetAtTime(q.x, tt, 0.03); p.positionY.setTargetAtTime(q.y, tt, 0.03); p.positionZ.setTargetAtTime(q.z, tt, 0.03); } else p.setPosition(q.x, q.y, q.z); };
  if (at) setPos(at, t);
  out.connect(p); p.connect(this.sceneBus || this.master);
  const send = ctx.createGain(); send.gain.value = 0.06; p.connect(send); send.connect(this.verbIn);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 2.5;
  const saw = ctx.createOscillator(); saw.type = 'sawtooth'; saw.frequency.value = 28;
  const sub = ctx.createOscillator(); sub.type = 'square'; sub.frequency.value = 14;
  const gs = ctx.createGain(); gs.gain.value = 0.5; const gb = ctx.createGain(); gb.gain.value = 0.35;
  saw.connect(gs); sub.connect(gb); gs.connect(lp); gb.connect(lp);
  // A slow wobble in level makes the idle lumpy instead of a pure tone.
  const body = ctx.createGain(); body.gain.value = 1; lp.connect(body); body.connect(out);
  const lfo = ctx.createOscillator(); lfo.frequency.value = 7; const lg = ctx.createGain(); lg.gain.value = 0.25; lfo.connect(lg); lg.connect(body.gain);
  const air = ctx.createBufferSource(); air.buffer = this.noiseBuf; air.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.9;
  const ga = ctx.createGain(); ga.gain.value = 0.05; air.connect(bp); bp.connect(ga); ga.connect(out);
  const tyre = ctx.createBufferSource(); tyre.buffer = this.noiseBuf; tyre.loop = true;
  const tp = ctx.createBiquadFilter(); tp.type = 'bandpass'; tp.frequency.value = 1900; tp.Q.value = 6;
  const gt = ctx.createGain(); gt.gain.value = 0; tyre.connect(tp); tp.connect(gt); gt.connect(out);
  for (const o of [saw, sub, lfo]) o.start(t);
  air.start(t, rnd(0, 1)); tyre.start(t, rnd(0, 1));
  out.gain.setTargetAtTime(0.32, t, 0.15);
  let stopped = false;
  return {
    set: ({ rpm = 0.15, load = 0.3, skid = 0 } = {}, q) => {
      if (stopped) return;
      const tt = ctx.currentTime, f = 28 + 190 * rpm;
      saw.frequency.setTargetAtTime(f, tt, 0.06); sub.frequency.setTargetAtTime(f / 2, tt, 0.06); lfo.frequency.setTargetAtTime(5 + f * 0.25, tt, 0.1);
      lp.frequency.setTargetAtTime(180 + f * (3 + 7 * load), tt, 0.06);
      out.gain.setTargetAtTime(0.18 + 0.22 * load + 0.1 * rpm, tt, 0.08);
      ga.gain.setTargetAtTime(0.03 + 0.12 * load * rpm, tt, 0.08); bp.frequency.setTargetAtTime(500 + 1400 * rpm, tt, 0.1);
      gt.gain.setTargetAtTime(Math.min(1, skid) * 0.65, tt, 0.04); tp.frequency.setTargetAtTime(1650 + 700 * Math.min(1, skid) + 150 * Math.random(), tt, 0.05); // squeal, wavering a little
      if (q) setPos(q, tt);
    },
    stop: () => {
      if (stopped) return; stopped = true;
      const tt = ctx.currentTime; out.gain.setTargetAtTime(0, tt, 0.12);
      try { for (const o of [saw, sub, lfo, air, tyre]) o.stop(tt + 0.7); } catch (e) { /* already stopped */ }
      setTimeout(() => { try { p.disconnect(); send.disconnect(); } catch (e) { /* gone */ } }, 1000);
    },
  };
};

// An electric scooter's hub motor: a low electric hum (a buzzy fundamental of 45–150 Hz rising with speed, its
// octave below, through a soft low-pass, with a slight mains-like flutter) over a low tyre rumble, plus the same
// tyre squeal band as the car engine when it skids. Same interface as engineLoop: { set({ rpm, load, skid }, pos), stop() }.
Sound.prototype.motorLoop = function (at) {
  if (!this.ctx) return null;
  const ctx = this.ctx, t = ctx.currentTime;
  const out = ctx.createGain(); out.gain.value = 0;
  const p = ctx.createPanner();
  p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 2.5; p.rolloffFactor = 1.2; p.maxDistance = 200;
  const setPos = (q, tt) => { if (p.positionX) { p.positionX.setTargetAtTime(q.x, tt, 0.03); p.positionY.setTargetAtTime(q.y, tt, 0.03); p.positionZ.setTargetAtTime(q.z, tt, 0.03); } else p.setPosition(q.x, q.y, q.z); };
  if (at) setPos(at, t);
  out.connect(p); p.connect(this.sceneBus || this.master);
  const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 45;
  const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 22.5;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; lp.Q.value = 1.2;
  const gHum = ctx.createGain(); gHum.gain.value = 0; const gSub = ctx.createGain(); gSub.gain.value = 0;
  hum.connect(lp); lp.connect(gHum); gHum.connect(out); sub.connect(gSub); gSub.connect(out);
  const flutter = ctx.createOscillator(); flutter.frequency.value = 11; const gf = ctx.createGain(); gf.gain.value = 0;
  flutter.connect(gf); gf.connect(gHum.gain);
  const road = ctx.createBufferSource(); road.buffer = this.noiseBuf; road.loop = true;
  const rl = ctx.createBiquadFilter(); rl.type = 'lowpass'; rl.frequency.value = 160;
  const gr = ctx.createGain(); gr.gain.value = 0; road.connect(rl); rl.connect(gr); gr.connect(out);
  const tyre = ctx.createBufferSource(); tyre.buffer = this.noiseBuf; tyre.loop = true;
  const tp = ctx.createBiquadFilter(); tp.type = 'bandpass'; tp.frequency.value = 2200; tp.Q.value = 7;
  const gt = ctx.createGain(); gt.gain.value = 0; tyre.connect(tp); tp.connect(gt); gt.connect(out);
  for (const o of [hum, sub, flutter]) o.start(t);
  road.start(t, rnd(0, 1)); tyre.start(t, rnd(0, 1));
  out.gain.setTargetAtTime(0.6, t, 0.1);
  let stopped = false;
  return {
    // rpm: 0..1 with speed; load: how hard the throttle is pressed.
    set: ({ rpm = 0, load = 0, skid = 0 } = {}, q) => {
      if (stopped) return;
      const tt = ctx.currentTime, f = 45 + 105 * rpm, on = Math.min(1, rpm * 5 + load * 0.6);
      hum.frequency.setTargetAtTime(f, tt, 0.12); sub.frequency.setTargetAtTime(f / 2, tt, 0.12);
      lp.frequency.setTargetAtTime(200 + 320 * rpm + 180 * load, tt, 0.1);
      const level = (0.05 + 0.1 * load + 0.05 * rpm) * on;
      gHum.gain.setTargetAtTime(level, tt, 0.08); gf.gain.setTargetAtTime(level * 0.25, tt, 0.08); gSub.gain.setTargetAtTime(0.12 * on * (0.5 + 0.5 * load), tt, 0.08);
      gr.gain.setTargetAtTime(0.16 * Math.min(1, rpm * 1.5), tt, 0.1); rl.frequency.setTargetAtTime(120 + 260 * rpm, tt, 0.1);
      gt.gain.setTargetAtTime(Math.min(1, skid) * 0.4, tt, 0.04); tp.frequency.setTargetAtTime(2000 + 500 * Math.min(1, skid) + 150 * Math.random(), tt, 0.05);
      if (q) setPos(q, tt);
    },
    stop: () => {
      if (stopped) return; stopped = true;
      const tt = ctx.currentTime; out.gain.setTargetAtTime(0, tt, 0.08);
      try { for (const o of [hum, sub, flutter, road, tyre]) o.stop(tt + 0.5); } catch (e) { /* already stopped */ }
      setTimeout(() => { try { p.disconnect(); } catch (e) { /* gone */ } }, 800);
    },
  };
};

// A handlebar bell: two quick strikes of a small brass dome (inharmonic partials ringing down).
Sound.prototype.bell = function (at) {
  if (!this.ctx) return;
  const ctx = this.ctx, t0 = ctx.currentTime;
  const p = ctx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 3; p.rolloffFactor = 1;
  if (at) { if (p.positionX) { p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z; } else p.setPosition(at.x, at.y, at.z); }
  p.connect(this.sceneBus || this.master);
  const send = ctx.createGain(); send.gain.value = 0.25; p.connect(send); send.connect(this.verbIn);
  for (const [dt, amp] of [[0, 0.5], [0.16, 0.42]]) {
    const t = t0 + dt;
    for (const [f, a, d] of [[2350, 1, 0.9], [3720, 0.5, 0.6], [5480, 0.3, 0.35], [6900, 0.15, 0.2]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.004);
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp * a * 0.35, t + 0.003); g.gain.exponentialRampToValueAtTime(1e-4, t + d);
      o.connect(g); g.connect(p); o.start(t); o.stop(t + d + 0.05);
    }
  }
  setTimeout(() => { try { p.disconnect(); send.disconnect(); } catch (e) { /* gone */ } }, 1500);
};

// A car horn, held: two reedy tones a third apart (about 410 and 515 Hz) through a resonant band, the
// way a dual-note horn sounds. Returns { set(pos), stop() }.
Sound.prototype.hornLoop = function (at) {
  if (!this.ctx) return null;
  const ctx = this.ctx, t = ctx.currentTime;
  const out = ctx.createGain(); out.gain.value = 0;
  const p = ctx.createPanner();
  p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 5; p.rolloffFactor = 1; p.maxDistance = 600;
  const setPos = (q, tt) => { if (p.positionX) { p.positionX.setTargetAtTime(q.x, tt, 0.03); p.positionY.setTargetAtTime(q.y, tt, 0.03); p.positionZ.setTargetAtTime(q.z, tt, 0.03); } else p.setPosition(q.x, q.y, q.z); };
  if (at) setPos(at, t);
  out.connect(p); p.connect(this.sceneBus || this.master);
  const send = ctx.createGain(); send.gain.value = 0.18; p.connect(send); send.connect(this.verbIn);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1500; bp.Q.value = 0.9;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 280;
  const shape = ctx.createWaveShaper(); const curve = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 127.5 - 1; curve[i] = Math.tanh(2.2 * x); } shape.curve = curve;
  shape.connect(hp); hp.connect(bp); bp.connect(out);
  const oscs = [410, 515].map((f) => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const g = ctx.createGain(); g.gain.value = 0.5; o.connect(g); g.connect(shape); o.start(t); return o; });
  out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(0.55, t + 0.02);
  let stopped = false;
  return {
    set: (q) => { if (!stopped && q) setPos(q, ctx.currentTime); },
    stop: () => {
      if (stopped) return; stopped = true;
      const tt = ctx.currentTime; out.gain.cancelScheduledValues(tt); out.gain.setValueAtTime(out.gain.value, tt); out.gain.linearRampToValueAtTime(0, tt + 0.04);
      for (const o of oscs) { try { o.stop(tt + 0.1); } catch (e) { /* already stopped */ } }
      setTimeout(() => { try { p.disconnect(); send.disconnect(); } catch (e) { /* gone */ } }, 400);
    },
  };
};

// What a surface sounds like underfoot or when hit, from its material and object names.
export function surfaceOf(hit) {
  if (!hit) return 'hard';
  const m = hit.material || (Array.isArray(hit.object.material) ? hit.object.material[hit.face?.materialIndex ?? 0] : hit.object.material);
  const s = `${m?.name || ''} ${m?.userData?.preset || ''} ${hit.object.name || ''}`.toLowerCase();
  if (/water|pool(?!.*(lining|mosaic|edge|coping))/.test(s)) return 'water';
  if (/gravel|pebble|shingle/.test(s)) return 'gravel';
  if (/grass|lawn|turf|soil|hedge|foliage|garden|planting|mulch|earth/.test(s)) return 'grass';
  if (/rug|carpet|wool|fabric|linen|cushion|velvet|textile|\bmat\b|sofa|bed/.test(s)) return 'soft';
  if (/paving|paver|pavement|footpath|asphalt|road|concrete/.test(s)) return 'hard';
  if (/tile|ceramic|porcelain|marble|terrazzo|travertine|granite|slate/.test(s)) return 'tile';
  if (/wood|oak|timber|walnut|cedar|deck|ash|pine|floorboard|parquet|plank|veneer|bamboo/.test(s)) return 'wood';
  if (/metal|steel|alu|zinc|brass|iron|copper|chrome|grate|grating/.test(s) || (m?.metalness ?? 0) > 0.6) return 'metal';
  if (/glass|glazing|window/.test(s)) return 'glass';
  return 'hard';
}
