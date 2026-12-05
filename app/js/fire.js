// Fire, built in code rather than loaded: a flame drawn by a shader on a handful of camera-facing sheets,
// a light that gutters with it, and sparks that rise on their own. Nothing here needs a texture or a file,
// so a fire costs a few hundred triangles and arrives instantly.
//
// The flame is the standard real-time approach rather than anything volumetric: layered sheets, each one
// shaped into a tongue and eaten away by scrolling noise, added together. What sells it is not any single
// sheet but the layering - three of them at different sizes, speeds and seeds read as depth, and because
// they are added rather than blended, where they overlap goes white-hot on its own, which is how a real
// flame behaves.
import * as THREE from 'three';

const FIRE_VERT = `
uniform float uSway, uTime, uSeed;
varying vec2 vUv;
void main() {
  vUv = uv;
  // Billboard about the vertical only: a flame leans towards the camera but never lies down, which is what
  // a full camera-facing quad would do when seen from above.
  vec3 p = position;
  float lean = sin(uTime * 0.7 + uSeed * 6.3) * uSway * uv.y * uv.y;
  p.x += lean;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec3 right = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 world = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz
             + right * (p.x * length(vec3(modelMatrix[0]))) + up * (p.y * length(vec3(modelMatrix[1])));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const FIRE_FRAG = `
precision highp float;
uniform float uTime, uSeed, uRise, uWidth, uSoft, uIntensity, uSmoke, uCurl, uBlue;
uniform vec3 uHot, uMid, uCool;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.02; a *= 0.5; }
  return v;
}

void main() {
  float h = vUv.y;                         // 0 at the base, 1 at the tip
  float x = (vUv.x - 0.5) * 2.0;

  // The flame leans and snakes as it climbs. One slow, smooth wander of the whole column, which is what
  // gives a real flame its S-curve instead of standing straight up like a cone.
  float snake = (fbm(vec2(h * 1.7 - uTime * uRise * 0.55, 11.0)) - 0.5) * 2.0;
  x -= snake * uCurl * smoothstep(0.0, 0.85, h);

  // The envelope the whole thing lives inside: widest just above the base, drawn to a point.
  float belly = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.18, 1.0, h));
  float width = uWidth * (0.18 + belly * 0.82);
  float body = 1.0 - smoothstep(0.0, max(0.02, width), abs(x));

  // Ribbons. The noise is squeezed hard along the flame's length, so its features come out long and thin
  // rather than round - and taking the ridges of it (the creases where the noise turns) leaves filaments
  // instead of clumps. This is the whole difference between fire and rising bubbles.
  vec2 q = vec2(x * 3.1, h * 1.15 - uTime * uRise);
  float warp = fbm(q * 0.5 + vec2(0.0, -uTime * uRise * 0.3));
  float n = fbm(q + warp * 0.75);
  float fil = 1.0 - abs(n * 2.0 - 1.0);
  fil = pow(max(0.0, fil), 2.2);

  // How much flame is at this pixel: the envelope, carved into ribbons, thinning as it rises.
  float dens = body * (0.22 + 1.35 * fil) - h * (0.30 + 0.55 * h);
  if (dens <= 0.0) discard;
  float a = smoothstep(0.0, uSoft, dens);

  // Colour by density, the way a real flame runs: soot-dark and translucent at the fringe, through red and
  // orange, to a yellow-white core where it burns hardest.
  vec3 col = mix(uCool, uMid, smoothstep(0.02, 0.35, dens));
  col = mix(col, uHot, smoothstep(1.00, 1.90, dens));
  col = mix(col, vec3(1.0, 0.96, 0.85), smoothstep(1.90, 2.60, dens) * 0.4);

  // The blue root. Where the gas first meets the air there is enough oxygen to burn completely, and that
  // burns blue; it sits low, at the very base, and only where the flame is dense.
  float root = smoothstep(0.30, 0.01, h) * smoothstep(0.08, 0.32, dens) * uBlue;
  col = mix(col, vec3(0.10, 0.38, 1.0), root);
  col *= 1.0 - 0.55 * root;   // the complete-combustion zone burns clean, and dim: it must not clip to white

  // The tip gives up its heat and goes to smoke.
  col = mix(col, vec3(0.05, 0.045, 0.045), smoothstep(0.62, 1.0, h) * uSmoke);
  col *= 0.5 + 0.9 * n;

  a *= 1.0 - smoothstep(0.42, 1.0, h) * 0.75;
  gl_FragColor = vec4(col * uIntensity, a);
}`;

const SPARK_VERT = `
uniform float uTime, uRise, uSpread, uLife, uPx;
attribute float aSeed;
varying float vFade;
float h11(float p) { return fract(sin(p * 127.1) * 43758.5453); }
void main() {
  // Each spark lives its own life over and over, so nothing needs updating from the CPU: its age comes from
  // the clock and its own seed, and where it is follows from that.
  float speed = 0.6 + h11(aSeed) * 0.8;
  float age = fract(uTime / uLife * speed + aSeed);
  float rise = age * uRise;
  float wob = sin(uTime * 2.3 + aSeed * 40.0) * uSpread * age;
  vec3 p = position + vec3(wob, rise, cos(uTime * 1.9 + aSeed * 31.0) * uSpread * age);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  // Bright and small when new, dim and dwindling as it cools near the top.
  vFade = (1.0 - age) * smoothstep(0.0, 0.12, age);
  // Sized in metres and converted to pixels by how far away it is, not by an arbitrary constant: a spark is
  // about a centimetre across, and at two metres that is a few pixels. The clamp is what stops one filling
  // the screen when the camera is right on top of it.
  float metres = (0.006 + h11(aSeed + 7.0) * 0.012) * vFade;
  gl_PointSize = clamp(metres * uPx / max(0.05, -mv.z), 1.0, 26.0);
  gl_Position = projectionMatrix * mv;
}`;

const SPARK_FRAG = `
precision mediump float;
uniform vec3 uColor;
varying float vFade;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d);
  if (r > 0.25) discard;
  gl_FragColor = vec4(uColor, (1.0 - r * 4.0) * vFade);
}`;

// How each kind of fire burns. Heights are in metres, and everything else follows from them.
export const FIRE_KINDS = {
  campfire: { blue: 0.8, curl: 0.3, h: 0.95, w: 0.62, sheets: 3, rise: 0.55, width: 0.72, soft: 0.16, smoke: 0.55, sway: 0.05,
    light: { colour: 0xff9440, power: 9, dist: 11, y: 0.5 }, sparks: 46, spark: 1.7 },
  brazier:  { blue: 0.8, curl: 0.26, h: 0.80, w: 0.52, sheets: 3, rise: 0.60, width: 0.70, soft: 0.15, smoke: 0.45, sway: 0.04,
    light: { colour: 0xffa048, power: 7, dist: 9, y: 0.45 }, sparks: 34, spark: 1.4 },
  // A gas pit burns as a row of small flames along a burner, not as one wide sheet, so its sheets are
  // spread across the trough instead of stacked on the spot.
  firepit:  { blue: 1.0, curl: 0.16, h: 0.42, w: 0.26, sheets: 7, spreadX: 1.08, rise: 0.8, width: 0.74, soft: 0.13, smoke: 0.1, sway: 0.03,
    light: { colour: 0xffb060, power: 6, dist: 8, y: 0.3 }, sparks: 0, spark: 0 },
  torch:    { blue: 0.7, curl: 0.22, h: 0.52, w: 0.26, sheets: 2, rise: 0.70, width: 0.66, soft: 0.14, smoke: 0.5, sway: 0.06,
    light: { colour: 0xff9838, power: 5, dist: 7, y: 0.25 }, sparks: 22, spark: 1.1 },
  candle:   { blue: 1.0, curl: 0.07, h: 0.085, w: 0.035, sheets: 1, rise: 0.30, width: 0.58, soft: 0.10, smoke: 0.3, sway: 0.012,
    light: { colour: 0xffc070, power: 0.5, dist: 2.2, y: 0.05 }, sparks: 0, spark: 0 },

  // Flame on its own, with nothing holding it. For putting fire on something of your own - a hearth in the
  // model, a burner, a brazier you have modelled yourself - or for scaling up into something larger than
  // any of the ready-made ones.
  flameSmall: { blue: 0.75, curl: 0.2, h: 0.34, w: 0.22, sheets: 2, rise: 0.62, width: 0.68, soft: 0.14, smoke: 0.4, sway: 0.03,
    light: { colour: 0xffa850, power: 2.2, dist: 4.5, y: 0.18 }, sparks: 14, spark: 0.8 },
  flameMedium: { blue: 0.8, curl: 0.3, h: 0.85, w: 0.55, sheets: 3, rise: 0.55, width: 0.72, soft: 0.16, smoke: 0.5, sway: 0.05,
    light: { colour: 0xff9440, power: 7, dist: 10, y: 0.4 }, sparks: 40, spark: 1.6 },
  bonfire: { blue: 0.7, curl: 0.42, h: 2.3, w: 1.5, sheets: 4, rise: 0.42, width: 0.78, soft: 0.19, smoke: 0.62, sway: 0.09,
    light: { colour: 0xff8c38, power: 12, dist: 18, y: 1.0 }, sparks: 90, spark: 3.4 },
  fireline: { blue: 1.0, curl: 0.16, h: 0.4, w: 0.24, sheets: 9, spreadX: 2.6, rise: 0.8, width: 0.74, soft: 0.13, smoke: 0.12, sway: 0.03,
    light: { colour: 0xffb060, power: 8, dist: 11, y: 0.25 }, sparks: 0, spark: 0 },

  // A tall column in the palette of the metaball fire simulation: its colour ramp runs deep red through red
  // to orange and never reaches white or yellow, which is what makes it read as a hotter, angrier fire than
  // the camp and hearth ones above. Taken from the ramp stops themselves, not matched by eye.
  column: { blue: 0.6, curl: 0.4, h: 3.4, w: 1.7, sheets: 4, rise: 0.40, width: 0.80, soft: 0.2, smoke: 0.58, sway: 0.1,
    light: { colour: 0xff5a18, power: 14, dist: 20, y: 1.4 }, sparks: 110, spark: 4.2,
    hot: [1.0, 0.60, 0.14], mid: [1.0, 0.24, 0.02], cool: [0.50, 0.03, 0.0] },
};

// The run of colour through a flame: a dark, sooty fringe, an orange body, a yellow core. White comes from
// the density on top of these rather than from the ramp, so only the very hottest places reach it.
const HOT = new THREE.Color(1.0, 0.70, 0.18);
const MID = new THREE.Color(1.0, 0.40, 0.05);
const COOL = new THREE.Color(0.42, 0.06, 0.01);

function flameMaterial(k, layer) {
  return new THREE.ShaderMaterial({
    vertexShader: FIRE_VERT, fragmentShader: FIRE_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: true,
    uniforms: {
      uTime: { value: 0 }, uSeed: { value: Math.random() * 50 + layer * 7.3 },
      uRise: { value: k.rise * (1 + layer * 0.18) }, uWidth: { value: k.width * (1 - layer * 0.12) },
      uSoft: { value: k.soft }, uSway: { value: k.sway }, uSmoke: { value: k.smoke },
      uCurl: { value: (k.curl ?? 0.28) * (1 + layer * 0.35) },
      uBlue: { value: k.blue ?? 1 },
      uIntensity: { value: k.spreadX ? 0.45 : (layer === 0 ? 0.55 : 0.15) },
      uHot: { value: k.hot ? new THREE.Color(...k.hot) : HOT.clone() },
      uMid: { value: k.mid ? new THREE.Color(...k.mid) : MID.clone() },
      uCool: { value: k.cool ? new THREE.Color(...k.cool) : COOL.clone() },
    },
  });
}

// The flame itself: sheets, sparks and the light, with no holder around it.
export function buildFlame(kindName = 'campfire') {
  const k = FIRE_KINDS[kindName] || FIRE_KINDS.campfire;
  const g = new THREE.Group();
  g.name = '__flame';
  for (let i = 0; i < k.sheets; i++) {
    const s = 1 - i * 0.16;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(k.w * s, k.h * s, 1, 1), flameMaterial(k, i));
    m.geometry.translate(0, k.h * s * 0.5, 0);
    m.position.y = 0.01;
    if (k.spreadX) {
      // Along the burner, with the ends a little shorter, the way a gas flame tails off at the edges.
      const t = k.sheets === 1 ? 0.5 : i / (k.sheets - 1);
      m.position.x = (t - 0.5) * k.spreadX;
      m.position.z = (Math.random() - 0.5) * 0.12;
      m.scale.y = 0.72 + 0.5 * Math.sin(t * Math.PI);
    }
    m.renderOrder = 10 + i;
    m.userData.flame = true;
    m.userData.noAO = true;     // light, not a surface: it must stay out of the occlusion prepass
    m.raycast = () => {};
    m.frustumCulled = false;
    m.castShadow = false; m.receiveShadow = false;
    g.add(m);
  }
  if (k.sparks) {
    const n = k.sparks, pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * k.w * 0.3;
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = k.h * 0.25; pos[i * 3 + 2] = Math.sin(a) * r;
      seed[i] = Math.random();
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    bg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const sp = new THREE.Points(bg, new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uRise: { value: k.spark }, uSpread: { value: k.w * 0.45 },
        uLife: { value: 2.4 }, uPx: { value: 700 },
        uColor: { value: k.hot ? new THREE.Color(...k.hot) : new THREE.Color(1.0, 0.62, 0.22) } },
    }));
    sp.userData.flame = true; sp.userData.noAO = true; sp.raycast = () => {}; sp.frustumCulled = false; sp.renderOrder = 14;
    g.add(sp);
  }
  if (k.light) {
    const l = new THREE.PointLight(k.light.colour, k.light.power, k.light.dist, 2);
    l.position.y = k.light.y;
    l.castShadow = false;           // a fire is rarely the only light, and shadow maps are what cost
    l.userData.fireLight = { base: k.light.power };
    g.add(l);
  }
  g.userData.fire = { kind: kindName, t: Math.random() * 40 };
  return g;
}

// ---------- The things that hold a fire ----------
// All built from primitives, so they weigh a few hundred triangles and need no files. Dimensions are real:
// a campfire ring is 70 cm across, a torch stands 1.6 m, a candle is 16 cm of wax.
const rock = () => new THREE.MeshStandardMaterial({ color: 0x6f6a63, roughness: 0.95, metalness: 0 });
const charred = () => new THREE.MeshStandardMaterial({ color: 0x2a241f, roughness: 0.95 });
const wood = () => new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.85 });
const iron = () => new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.55, metalness: 0.85 });
const wax = () => new THREE.MeshStandardMaterial({ color: 0xf0e6d2, roughness: 0.6 });

function mesh(geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; }

const HOLDER = {
  campfire(g) {
    const stone = rock();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2, r = 0.35;
      const s = mesh(new THREE.DodecahedronGeometry(0.075 + Math.random() * 0.03, 0), stone,
        Math.cos(a) * r, 0.04, Math.sin(a) * r);
      s.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      s.scale.y = 0.75; g.add(s);
    }
    const log = new THREE.CylinderGeometry(0.045, 0.05, 0.52, 7);
    const w = wood(), c = charred();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI + 0.4;
      const l = mesh(log, i % 2 ? w : c, Math.cos(a) * 0.08, 0.06, Math.sin(a) * 0.08);
      l.rotation.set(Math.PI / 2 - 0.22, a, 0); g.add(l);
    }
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.03, 16), charred(), 0, 0.015, 0));
  },
  brazier(g) {
    const fe = iron();
    g.add(mesh(new THREE.CylinderGeometry(0.28, 0.2, 0.2, 18, 1, true), fe, 0, 0.62, 0));
    g.add(mesh(new THREE.TorusGeometry(0.28, 0.018, 6, 20).rotateX(Math.PI / 2), fe, 0, 0.72, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.015, 18), charred(), 0, 0.525, 0));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.56, 6), fe, Math.cos(a) * 0.15, 0.28, Math.sin(a) * 0.15);
      leg.rotation.set(Math.cos(a) * 0.16, 0, -Math.sin(a) * 0.16); g.add(leg);
    }
  },
  firepit(g) {
    const stone = new THREE.MeshStandardMaterial({ color: 0x8d8a85, roughness: 0.8 });
    g.add(mesh(new THREE.BoxGeometry(1.5, 0.34, 0.75), stone, 0, 0.17, 0));
    g.add(mesh(new THREE.BoxGeometry(1.34, 0.06, 0.58), charred(), 0, 0.345, 0));
    const peb = new THREE.MeshStandardMaterial({ color: 0x4a4744, roughness: 0.9 });
    for (let i = 0; i < 26; i++) {
      const p = mesh(new THREE.DodecahedronGeometry(0.035 + Math.random() * 0.02, 0), peb,
        (Math.random() - 0.5) * 1.2, 0.38, (Math.random() - 0.5) * 0.46);
      p.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3); g.add(p);
    }
  },
  torch(g) {
    g.add(mesh(new THREE.CylinderGeometry(0.028, 0.035, 1.45, 8), wood(), 0, 0.725, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.075, 0.045, 0.17, 10), iron(), 0, 1.5, 0));
    g.add(mesh(new THREE.SphereGeometry(0.06, 8, 6), charred(), 0, 1.57, 0));
  },
  candle(g) {
    g.add(mesh(new THREE.CylinderGeometry(0.032, 0.034, 0.16, 14), wax(), 0, 0.08, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 0.016, 4), charred(), 0, 0.166, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.012, 16), iron(), 0, 0.006, 0));
  },
};

// Where the flame sits on each holder.
const FLAME_AT = { campfire: 0.09, brazier: 0.54, firepit: 0.37, torch: 1.57, candle: 0.168, blendfire: 0 };

export function buildFireObject(kind) {
  const g = new THREE.Group();
  g.name = kind;
  HOLDER[kind]?.(g);              // a kind with no holder listed is flame and nothing else
  const flame = SHEET_KINDS[kind] ? buildSheetFire(kind) : buildFlame(kind);
  flame.position.y = FLAME_AT[kind] ?? 0;
  g.add(flame);
  g.userData.hasFire = true;
  return g;
}

// ---------- Running them ----------
// Clones share their materials, so every fire would otherwise burn in perfect step with every other. Each
// instance gets its own copy and its own seed, which is what makes two fires side by side look like two.
export function prepFireInstance(node) {
  node.traverse((o) => {
    if (o.userData?.flame && o.material?.isShaderMaterial) {
      o.material = o.material.clone();
      if (o.material.uniforms.uSeed) o.material.uniforms.uSeed.value = Math.random() * 50;
      o.raycast = () => {};
    }
    if (o.isLight && o.userData?.fireLight) o.userData.fireLight = { ...o.userData.fireLight, phase: Math.random() * 100 };
  });
  const f = node.getObjectByName('__flame');
  if (f) f.userData.fire = { ...(f.userData.fire || {}), t: Math.random() * 40 };
  return node;
}

// Advance one fire. The light gutters on a sum of two unrelated rhythms, which reads as unsteady rather
// than as a wobble with a period you can count.
// How many pixels one metre covers at one metre from the camera, which is what turns a spark's real size
// into a size on screen.
export function pixelScale(camera, heightPx) {
  return heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
}

export function tickFire(node, dt, px) {
  let any = false;
  node.traverse((o) => {
    if (o.userData?.flame && o.material?.uniforms?.uTime) {
      o.material.uniforms.uTime.value += dt;
      if (px && o.material.uniforms.uPx) o.material.uniforms.uPx.value = px;
      if (o.userData.sheetFps) o.material.uniforms.uFrame.value += dt * o.userData.sheetFps;
      any = true;
    }
    if (o.isLight && o.userData?.fireLight) {
      const L = o.userData.fireLight;
      L.t = (L.t || 0) + dt; const p = L.phase || 0;
      const f = 0.78 + 0.16 * Math.sin(L.t * 9.1 + p) + 0.10 * Math.sin(L.t * 23.7 + p * 2.1);
      o.intensity = L.base * f;
      any = true;
    }
  });
  return any;
}

// ---------- A fire baked from frames ----------
// A sheet of 64 rendered frames played in order on a billboard. This is how you carry a look that cannot be
// computed in a shader - a fluid simulation, say - into something a browser can draw: the cost is one
// texture and one quad, whatever the simulation behind it took to make.
//
// Two frames are sampled and blended rather than one, so a flipbook running slower than the frame rate
// dissolves between its frames instead of stepping. The loop seam is the one thing it cannot hide: the last
// frame does not follow into the first, and no amount of blending makes a simulation loop that was not made
// to.
const SHEET_VERT = `
varying vec2 vUv;
uniform float uSway, uTime;
void main() {
  vUv = uv;
  vec3 right = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
  float lean = sin(uTime * 0.6) * uSway * uv.y * uv.y;
  vec3 world = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz
             + right * ((position.x + lean) * length(vec3(modelMatrix[0])))
             + vec3(0.0, 1.0, 0.0) * (position.y * length(vec3(modelMatrix[1])));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const SHEET_FRAG = `
precision mediump float;
uniform sampler2D uSheet;
uniform vec2 uGrid;          // columns, rows
uniform float uFrame, uIntensity;
varying vec2 vUv;
vec4 cell(float i) {
  float c = mod(i, uGrid.x), r = floor(i / uGrid.x);
  vec2 s = vec2(1.0) / uGrid;
  // Rows run downwards in the sheet, upwards in texture space.
  vec2 uv = (vec2(c, uGrid.y - 1.0 - r) + vUv) * s;
  return texture2D(uSheet, uv);
}
void main() {
  float n = uGrid.x * uGrid.y;
  float f = mod(uFrame, n);
  vec4 a = cell(floor(f)), b = cell(mod(floor(f) + 1.0, n));
  vec4 c = mix(a, b, fract(f));
  if (c.a < 0.004) discard;
  gl_FragColor = vec4(c.rgb * uIntensity, c.a);
}`;

// Fires baked to a sheet rather than computed. `url` is the atlas, `fps` how fast it was rendered.
export const SHEET_KINDS = {
  // Width follows the shape of the baked frames (0.348 of their height), or the billboard would stretch
  // the flame sideways. Baked with no tone curve, so the colours arrive as authored and the viewer's own
  // tone mapping is the only one applied.
  blendfire: { url: './models/fire/blendfire.webp', cols: 8, rows: 8, fps: 24,
    h: 3.2, w: 1.11, sway: 0.03, intensity: 1.5,
    light: { colour: 0xff8428, power: 11, dist: 17, y: 1.1 } },
};

export function buildSheetFire(kindName, loader) {
  const k = SHEET_KINDS[kindName];
  if (!k) return new THREE.Group();
  const g = new THREE.Group();
  g.name = '__flame';
  const tex = (loader || new THREE.TextureLoader()).load(k.url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;         // mipmaps would bleed one frame of the sheet into the next
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(k.w, k.h, 1, 1), new THREE.ShaderMaterial({
    vertexShader: SHEET_VERT, fragmentShader: SHEET_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uSheet: { value: tex }, uGrid: { value: new THREE.Vector2(k.cols, k.rows) },
      uFrame: { value: Math.random() * k.cols * k.rows }, uIntensity: { value: k.intensity },
      uTime: { value: 0 }, uSway: { value: k.sway } },
  }));
  m.geometry.translate(0, k.h * 0.5, 0);
  m.userData.flame = true; m.userData.noAO = true; m.userData.sheetFps = k.fps;
  m.raycast = () => {}; m.frustumCulled = false; m.renderOrder = 11;
  m.castShadow = false; m.receiveShadow = false;
  g.add(m);
  if (k.light) {
    const l = new THREE.PointLight(k.light.colour, k.light.power, k.light.dist, 2);
    l.position.y = k.light.y; l.castShadow = false;
    l.userData.fireLight = { base: k.light.power };
    g.add(l);
  }
  g.userData.fire = { kind: kindName };
  return g;
}
