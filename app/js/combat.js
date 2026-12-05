// Walk-mode blaster: the gun model, hitscan shots with visible tracers and trajectory trails, impact marks
// projected onto the building (bullet holes fade away, glass cracks, sparks and dust), and CS-style spray
// tags using the 3Dbuildings.ai logo.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const TRACER_SPEED = 140; // m/s on screen: fast, but slow enough to follow the round
const HOLE_LIFE = 15, HOLE_FADE = 3, MAX_HOLES = 120, MAX_KEPT = 400, MAX_SPRAYS = 8;
const see = (m) => !!m && (m.transmission > 0 || (m.transparent && m.opacity < 0.95) || !!m.userData?.glass || !!m.userData?.fastGlass);
const matOf = (h) => (Array.isArray(h.object.material) ? h.object.material[h.face?.materialIndex ?? 0] : h.object.material);
const rand = (a, b) => a + Math.random() * (b - a);

// ---------- Gun ----------
// A compact sci-fi rifle in the robot's style. Origin at the stock, barrel along -Z.
// grip / fore: where the right and left hands hold it (gun space).
export function makeGun() {
  const shell = new THREE.MeshPhysicalMaterial({ name: 'Blaster shell', color: '#eceef0', roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.15 });
  const dark = new THREE.MeshStandardMaterial({ name: 'Blaster body', color: '#1a1d21', roughness: 0.4, metalness: 0.6 });
  const glow = new THREE.MeshStandardMaterial({ name: 'Blaster light', color: '#0a9bea', emissive: '#0a9bea', emissiveIntensity: 2.5, roughness: 0.4 });
  const g = new THREE.Group(); g.name = '__gun';
  const box = (w, h, d, r, m, x, y, z, rx = 0) => { const o = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, r), m); o.position.set(x, y, z); o.rotation.x = rx; g.add(o); return o; };
  const cyl = (r, l, m, z) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 16).rotateX(Math.PI / 2), m); o.position.set(0, 0.008, z); g.add(o); return o; };
  box(0.055, 0.075, 0.30, 0.012, dark, 0, 0, -0.12);
  box(0.062, 0.035, 0.22, 0.012, shell, 0, 0.05, -0.15);
  box(0.05, 0.052, 0.14, 0.012, shell, 0, -0.004, -0.31);
  box(0.038, 0.062, 0.13, 0.012, shell, 0, -0.006, 0.08);
  box(0.03, 0.095, 0.042, 0.008, dark, 0, -0.08, -0.015, 0.28);
  box(0.026, 0.1, 0.05, 0.006, dark, 0, -0.085, -0.13, -0.15);
  box(0.02, 0.026, 0.06, 0.005, dark, 0, 0.08, -0.12);
  box(0.004, 0.008, 0.17, 0.002, glow, 0.032, 0.022, -0.16);
  box(0.004, 0.008, 0.17, 0.002, glow, -0.032, 0.022, -0.16);
  cyl(0.011, 0.11, dark, -0.43);
  cyl(0.017, 0.04, dark, -0.495);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; o.userData.noAO = true; } });
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.008, -0.525); g.add(muzzle);
  return { group: g, muzzle, glow, grip: new THREE.Vector3(0, -0.075, -0.01), fore: new THREE.Vector3(0, -0.035, -0.3) };
}

// ---------- Procedural textures ----------
function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, srgb = true) { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
function blob(x, cx, cy, r, jag, n = 18) {
  x.beginPath();
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, rr = r * (1 + (Math.random() - 0.5) * jag); i ? x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr) : x.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  x.closePath();
}
function holeTexture() {
  const [c, x] = canvas(128), m = 64;
  // Chipped, lighter spall around the hole.
  for (let i = 0; i < 16; i++) { const a = Math.random() * Math.PI * 2, d = rand(10, 26); x.fillStyle = `rgba(232,226,214,${rand(0.25, 0.55)})`; blob(x, m + Math.cos(a) * d, m + Math.sin(a) * d, rand(4, 10), 0.8, 7); x.fill(); }
  // Scorch and the hole itself.
  let g = x.createRadialGradient(m, m, 4, m, m, 34); g.addColorStop(0, 'rgba(18,16,14,0.95)'); g.addColorStop(0.45, 'rgba(30,26,22,0.55)'); g.addColorStop(1, 'rgba(30,26,22,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  blob(x, m, m, 9, 0.35); g = x.createRadialGradient(m - 2, m - 2, 1, m, m, 10); g.addColorStop(0, '#000'); g.addColorStop(1, '#16130f'); x.fillStyle = g; x.fill();
  x.strokeStyle = 'rgba(200,190,175,0.35)'; x.lineWidth = 1.2; x.stroke();
  return tex(c);
}
function crackTexture() {
  const [c, x] = canvas(256), m = 128;
  x.lineCap = 'round';
  const arms = 9 + Math.floor(Math.random() * 5);
  for (let i = 0; i < arms; i++) {
    let a = (i / arms) * Math.PI * 2 + rand(-0.2, 0.2), px = m, py = m; const len = rand(60, 122);
    x.beginPath(); x.moveTo(px, py);
    for (let s = 0; s < len; s += 8) { a += rand(-0.25, 0.25); px += Math.cos(a) * 8; py += Math.sin(a) * 8; x.lineTo(px, py); }
    x.strokeStyle = `rgba(255,255,255,${rand(0.55, 0.85)})`; x.lineWidth = rand(0.8, 1.6); x.stroke();
  }
  for (let r = 18; r < 70; r += rand(14, 22)) { x.beginPath(); for (let k = 0; k < 3; k++) { const a0 = rand(0, Math.PI * 2); x.moveTo(m + Math.cos(a0) * r, m + Math.sin(a0) * r); x.arc(m, m, r * rand(0.95, 1.05), a0, a0 + rand(0.4, 1.1)); } x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = 0.8; x.stroke(); }
  const g = x.createRadialGradient(m, m, 0, m, m, 16); g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.5, 'rgba(235,245,250,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  blob(x, m, m, 5, 0.5); x.fillStyle = 'rgba(20,24,28,0.9)'; x.fill();
  return tex(c);
}
function dotTexture() {
  const [c, x] = canvas(64), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return tex(c, false);
}
function flashTexture() {
  const [c, x] = canvas(128), m = 64;
  let g = x.createRadialGradient(m, m, 0, m, m, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,236,190,0.9)'); g.addColorStop(0.5, 'rgba(255,170,80,0.25)'); g.addColorStop(1, 'rgba(255,140,40,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + rand(-0.2, 0.2); x.save(); x.translate(m, m); x.rotate(a); g = x.createLinearGradient(0, 0, 60, 0); g.addColorStop(0, 'rgba(255,240,200,0.9)'); g.addColorStop(1, 'rgba(255,180,90,0)'); x.fillStyle = g; x.beginPath(); x.moveTo(0, -5); x.lineTo(rand(40, 62), 0); x.lineTo(0, 5); x.fill(); x.restore(); }
  return tex(c, false);
}
function streakTexture() {
  // u runs tail (0) to head (1); v across the ribbon.
  const [c, x] = canvas(128, 16);
  const img = x.createImageData(128, 16);
  for (let j = 0; j < 16; j++) for (let i = 0; i < 128; i++) {
    const u = i / 127, v = Math.abs(j / 15 - 0.5) * 2;
    const a = Math.pow(u, 1.6) * Math.pow(Math.max(0, 1 - v * v), 1.5);
    const k = (j * 128 + i) * 4; img.data[k] = 255; img.data[k + 1] = 255; img.data[k + 2] = 255; img.data[k + 3] = a * 255;
  }
  x.putImageData(img, 0, 0); return tex(c, false);
}
function trailTexture() {
  const [c, x] = canvas(4, 16), g = x.createLinearGradient(0, 0, 0, 16);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 4, 16); return tex(c, false);
}

// The rocket mark, taken straight from the logo in the page so there is only ever one drawing of it.
async function markImage() {
  const svg = document.querySelector('.logo .mark');
  if (!svg) return null;
  const el = svg.cloneNode(true);
  // Carry the colours over: the live mark takes them from CSS tokens, which a detached copy would not see.
  const cs = getComputedStyle(svg);
  for (const k of ['--hull-1', '--hull-2', '--hull-3', '--hull-4', '--hull-edge', '--fin-1', '--fin-2', '--flame-1', '--flame-2', '--flame-3']) {
    el.style.setProperty(k, cs.getPropertyValue(k).trim() || '#64748B');
  }
  el.setAttribute('width', '500'); el.setAttribute('height', '268');
  el.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    return img;
  } catch (e) { return null; } finally { URL.revokeObjectURL(url); }
}

// The spray tag: the 3Dbuildings.ai logo (the rocket mark and wordmark, "Explorer" in Caveat with the brand
// dots) on a dark plate, with overspray mist, soft edges and paint grain.
async function sprayTexture() {
  try { await Promise.race([document.fonts.load('700 120px Caveat'), document.fonts.load('600 90px "Josefin Sans"'), new Promise((r) => setTimeout(r, 1500))]); } catch (e) { /* fallback fonts */ }
  const W = 1024, H = 512;
  const [art, a] = canvas(W, H);
  const plate = (ctx, pad) => { ctx.beginPath(); ctx.roundRect(70 - pad, 78 - pad, W - 140 + pad * 2, H - 156 + pad * 2, 44 + pad); };
  a.filter = 'blur(16px)'; a.fillStyle = 'rgba(14,17,21,0.45)'; plate(a, 14); a.fill();
  a.filter = 'blur(2.5px)'; a.fillStyle = 'rgba(17,21,25,0.9)'; plate(a, 0); a.fill();
  a.filter = 'none';
  // Overspray speckle around the plate edge.
  for (let i = 0; i < 2600; i++) {
    const side = Math.random(), t = Math.random(), d = Math.pow(Math.random(), 2) * 34;
    let px, py;
    if (side < 0.35) { px = 70 + t * (W - 140); py = Math.random() < 0.5 ? 78 - d : H - 78 + d; }
    else if (side < 0.7) { px = Math.random() < 0.5 ? 70 - d : W - 70 + d; py = 78 + t * (H - 156); }
    else continue;
    a.fillStyle = `rgba(17,21,25,${0.25 + Math.random() * 0.5})`; a.fillRect(px, py, rand(1, 2.6), rand(1, 2.6));
  }
  // The rocket mark and the wordmark beside it, as one lockup across the top of the plate.
  const mark = await markImage();
  const fw = 52;
  a.font = `600 ${fw}px "Josefin Sans", "IBM Plex Sans", system-ui, sans-serif`;
  const word = '3DBUILDINGS.AI', track = fw * 0.16;
  const wordW = a.measureText(word).width + track * (word.length - 1);
  const markW = mark ? 190 : 0, lockW = markW + (mark ? 20 : 0) + wordW;
  let lx = (W - lockW) / 2;
  const midY = 182;
  if (mark) {
    a.filter = 'blur(0.8px)';
    a.drawImage(mark, lx, midY - 51, markW, Math.round((markW * 268) / 500));
    a.filter = 'none';
    lx += markW + 20;
  }
  // Drawn letter by letter so the wordmark keeps the brand's wide tracking, and with "3D" and ".AI" picked out.
  a.textBaseline = 'alphabetic';
  let wx = lx;
  for (let i = 0; i < word.length; i++) {
    const blue = i < 2 || i >= word.length - 3;
    a.filter = 'blur(9px)'; a.fillStyle = blue ? 'rgba(10,155,234,0.4)' : 'rgba(242,239,233,0.25)';
    a.fillText(word[i], wx, midY + 18);
    a.filter = 'blur(0.9px)'; a.fillStyle = blue ? '#0a9bea' : '#f2efe9';
    a.fillText(word[i], wx, midY + 18);
    wx += a.measureText(word[i]).width + track;
  }
  a.filter = 'none';
  // "Explorer" with the brand dots between the letters, as in the header logo.
  const letters = 'Explorer'.split(''), dots = ['#ff5a5f', '#ffb400', '#2ec4b6', '#7b61ff', '#0a9bea', '#ff5a5f', '#ffb400'];
  const fs = 150; a.font = `700 ${fs}px Caveat, 'Segoe Script', cursive`; a.textBaseline = 'alphabetic';
  const gap = fs * 0.11, dot = fs * 0.085, widths = letters.map((ch) => a.measureText(ch).width);
  const total = widths.reduce((s, w) => s + w, 0) + (letters.length - 1) * (gap * 2 + dot * 2);
  let cx = (W - total) / 2; const by = 396;
  letters.forEach((ch, i) => {
    a.filter = 'blur(0.8px)'; a.fillStyle = '#f2efe9'; a.fillText(ch, cx, by); cx += widths[i];
    if (i < dots.length) {
      cx += gap; a.filter = 'blur(0.6px)'; a.fillStyle = dots[i];
      a.beginPath(); a.arc(cx + dot, by - fs * 0.14 - dot * 0.2, dot, 0, Math.PI * 2); a.fill();
      cx += dot * 2 + gap;
    }
  });
  a.filter = 'none';
  // Paint grain: thin the alpha slightly in a fine noise so it reads as sprayed, not printed.
  const img = a.getImageData(0, 0, W, H), p = img.data;
  for (let i = 3; i < p.length; i += 4) if (p[i]) p[i] = p[i] * (0.82 + Math.random() * 0.18);
  a.putImageData(img, 0, 0);
  return tex(art);
}

// ---------- Decal projection ----------
// Projects a w × h × depth box onto a mesh. Only triangles near the box are visited (BVH shapecast), each is
// clipped to the box, and the result is a world-space geometry that wraps across corners and curves.
const DOWNV = new THREE.Vector3(0, -1, 0);
export function decalGeometry(mesh, point, normal, upHint, w, h, depth) {
  const z = normal.clone().normalize();
  let y = upHint.clone().addScaledVector(z, -upHint.dot(z));
  if (y.lengthSq() < 1e-6) y = Math.abs(z.y) < 0.9 ? new THREE.Vector3(0, 1, 0).addScaledVector(z, -z.y) : new THREE.Vector3(0, 0, -1).addScaledVector(z, -z.z);
  y.normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  const frame = new THREE.Matrix4().makeBasis(x, y, z).setPosition(point);
  const toDecal = frame.clone().invert().multiply(mesh.matrixWorld);
  const toLocal = mesh.matrixWorld.clone().invert();
  const box = new THREE.Box3(), v = new THREE.Vector3();
  for (let i = 0; i < 8; i++) box.expandByPoint(v.set(i & 1 ? w / 2 : -w / 2, i & 2 ? h / 2 : -h / 2, i & 4 ? depth / 2 : -depth / 2).applyMatrix4(frame).applyMatrix4(toLocal));
  const pos = [], uv = [], nor = [];
  const hw = w / 2, hh = h / 2, hd = depth / 2;
  const planes = [[0, 1, hw], [0, -1, hw], [1, 1, hh], [1, -1, hh], [2, 1, hd], [2, -1, hd]];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const nW = new THREE.Vector3();
  const tri = (pa, pb, pc) => {
    a.copy(pa).applyMatrix4(toDecal); b.copy(pb).applyMatrix4(toDecal); c.copy(pc).applyMatrix4(toDecal);
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    const L = n.length(); if (L < 1e-12) return;
    n.divideScalar(L);
    if (Math.abs(n.z) < 0.2) return; // edge-on to the projection
    if (n.z < 0) n.negate();
    let poly = [a.clone(), b.clone(), c.clone()];
    for (const [ax, sg, lim] of planes) {
      const out = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        const dp = lim - sg * p.getComponent(ax), dq = lim - sg * q.getComponent(ax);
        if (dp >= 0) out.push(p);
        if ((dp >= 0) !== (dq >= 0)) out.push(p.clone().lerp(q, dp / (dp - dq)));
      }
      poly = out; if (poly.length < 3) return;
    }
    nW.copy(n).transformDirection(frame);
    for (let i = 1; i < poly.length - 1; i++) for (const p of [poly[0], poly[i], poly[i + 1]]) {
      uv.push(p.x / w + 0.5, p.y / h + 0.5);
      const wp = p.clone().applyMatrix4(frame).addScaledVector(nW, 0.0015);
      pos.push(wp.x, wp.y, wp.z); nor.push(nW.x, nW.y, nW.z);
    }
  };
  const g = mesh.geometry, P = g.attributes.position;
  if (g.boundsTree) {
    g.boundsTree.shapecast({ intersectsBounds: (bx) => bx.intersectsBox(box), intersectsTriangle: (t) => { tri(t.a, t.b, t.c); return false; } });
  } else if (P && (g.index ? g.index.count : P.count) < 150000) {
    const I = g.index, cnt = I ? I.count : P.count, pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3();
    for (let i = 0; i < cnt; i += 3) {
      pa.fromBufferAttribute(P, I ? I.getX(i) : i); pb.fromBufferAttribute(P, I ? I.getX(i + 1) : i + 1); pc.fromBufferAttribute(P, I ? I.getX(i + 2) : i + 2);
      if (box.containsPoint(pa) || box.containsPoint(pb) || box.containsPoint(pc)) tri(pa, pb, pc);
    }
  }
  if (!pos.length) {
    // Skinned/instanced or unsupported mesh: a flat quad on the surface.
    for (const [px, py] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      const wp = new THREE.Vector3(px * hw, py * hh, 0.002).applyMatrix4(frame);
      pos.push(wp.x, wp.y, wp.z); uv.push((px + 1) / 2, (py + 1) / 2); nor.push(z.x, z.y, z.z);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return geo;
}

// ---------- Particles ----------
class Particles {
  constructor(n, { additive = false, size = 0.03, map }) {
    this.n = n; this.i = 0; this.alive = 0;
    const g = new THREE.BufferGeometry();
    this.p = new Float32Array(n * 3); this.c = new Float32Array(n * 4);
    this.vel = new Float32Array(n * 3); this.life = new Float32Array(n); this.max = new Float32Array(n); this.grav = new Float32Array(n); this.base = new Float32Array(n * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size, map, vertexColors: true, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: true }));
    this.points.frustumCulled = false; this.points.renderOrder = 12; this.points.userData.noAO = true; this.points.name = '__fx';
  }
  emit(at, normal, count, { speed = 2, spread = 0.9, color = [1, 1, 1, 1], life = 0.5, gravity = 9.8, jitter = 0.15 }) {
    const t = new THREE.Vector3(), o = new THREE.Vector3();
    for (let k = 0; k < count; k++) {
      const i = this.i; this.i = (this.i + 1) % this.n;
      o.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(spread);
      t.copy(normal).add(o).normalize().multiplyScalar(speed * rand(0.4, 1.2));
      this.p[i * 3] = at.x; this.p[i * 3 + 1] = at.y; this.p[i * 3 + 2] = at.z;
      this.vel[i * 3] = t.x; this.vel[i * 3 + 1] = t.y; this.vel[i * 3 + 2] = t.z;
      this.max[i] = this.life[i] = life * rand(0.6, 1.3); this.grav[i] = gravity;
      for (let j = 0; j < 4; j++) this.base[i * 4 + j] = color[j] * (j < 3 ? rand(1 - jitter, 1 + jitter) : 1);
    }
    this.alive = this.n;
  }
  update(dt) {
    if (!this.alive) return false;
    let any = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { this.c[i * 4 + 3] = 0; continue; }
      any++;
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      const drag = Math.exp(-dt * 2.5);
      for (let j = 0; j < 3; j++) { this.vel[i * 3 + j] *= drag; this.p[i * 3 + j] += this.vel[i * 3 + j] * dt; }
      const k = Math.max(0, this.life[i] / this.max[i]);
      for (let j = 0; j < 3; j++) this.c[i * 4 + j] = this.base[i * 4 + j];
      this.c[i * 4 + 3] = this.base[i * 4 + 3] * k * k;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
    if (!any) this.alive = 0;
    return any > 0;
  }
  clear() { this.life.fill(0); this.c.fill(0); this.alive = 0; this.points.geometry.attributes.color.needsUpdate = true; }
}

// ---------- Ribbons (tracer streaks and trajectory trails) ----------
function ribbon(map, color, opacity) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 0, 1, 1], 2));
  g.setIndex([0, 2, 1, 2, 3, 1]);
  const m = new THREE.MeshBasicMaterial({ map, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const r = new THREE.Mesh(g, m); r.frustumCulled = false; r.renderOrder = 11; r.userData.noAO = true; r.name = '__fx';
  return r;
}
const _s = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Vector3();
function setRibbon(r, a, b, width, cam) {
  _d.subVectors(b, a); _m.addVectors(a, b).multiplyScalar(0.5).sub(cam).negate();
  _s.crossVectors(_d, _m); if (_s.lengthSq() < 1e-12) _s.set(0, 1, 0); _s.normalize().multiplyScalar(width / 2);
  const p = r.geometry.attributes.position.array;
  p[0] = a.x - _s.x; p[1] = a.y - _s.y; p[2] = a.z - _s.z; p[3] = a.x + _s.x; p[4] = a.y + _s.y; p[5] = a.z + _s.z;
  p[6] = b.x - _s.x; p[7] = b.y - _s.y; p[8] = b.z - _s.z; p[9] = b.x + _s.x; p[10] = b.y + _s.y; p[11] = b.z + _s.z;
  r.geometry.attributes.position.needsUpdate = true;
}

export class Combat {
  constructor(viewer) {
    this.v = viewer;
    this.root = new THREE.Group(); this.root.name = '__combat';
    viewer.scene.add(this.root);
    this.T = { hole: holeTexture(), crack: crackTexture(), dot: dotTexture(), flash: flashTexture(), streak: streakTexture(), trail: trailTexture() };
    this.sparks = new Particles(400, { additive: true, size: 0.022, map: this.T.dot });
    this.dust = new Particles(600, { size: 0.045, map: this.T.dot });
    this.root.add(this.sparks.points, this.dust.points);
    this.shots = []; this.holes = []; this.sprays = []; this.flashes = [];
    this.pool = [];
    this.sprayTex = null; sprayTexture().then((t) => { this.sprayTex = t; }).catch(() => {});
    // Marks and tags move with what they are on: a car being driven, a placed object moved, a door opening.
    viewer.addEventListener('beforeRender', () => this.followAll());
    // Zero-area stand-ins with the same material kinds, so their shaders compile up front and the first
    // shot does not stall.
    const warm = new THREE.BufferGeometry();
    warm.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    warm.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
    warm.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    const D = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    for (const m of [new THREE.MeshStandardMaterial({ ...D, map: this.T.hole, roughness: 0.95 }), new THREE.MeshBasicMaterial({ ...D, map: this.T.crack }),
      new THREE.MeshBasicMaterial({ map: this.T.streak, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })]) {
      const o = new THREE.Mesh(warm, m); o.frustumCulled = false; o.userData.noAO = true; o.name = '__fx'; this.root.add(o);
    }
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.T.flash, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    sp.scale.setScalar(1e-4); sp.name = '__fx'; this.root.add(sp);
    this.sprayHint = null;
    viewer.addEventListener('tick', (e) => this.update(e.detail.dt));
    viewer.addEventListener('model', () => this.clear(true));
  }

  // Bullet path from the muzzle, through any glass (which cracks), to the first solid surface.
  trace(from, dir, far = 250) {
    const pass = this.v.passPlants; this.v.passPlants = false; // shots still hit trees
    try { return this.traceAll(from, dir, far); } finally { this.v.passPlants = pass; }
  }
  traceAll(from, dir, far) {
    const ev = []; let o = from.clone(), left = far, travelled = 0;
    for (let k = 0; k < 4 && left > 0; k++) {
      const h = this.v.rayHit(o, dir, left);
      if (!h) break;
      const m = matOf(h), dist = travelled + h.distance;
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate();
      if (n.dot(dir) > 0) n.negate();
      ev.push({ dist, point: h.point.clone(), normal: n, object: h.object, material: m, glass: see(m), faceIndex: h.faceIndex, instanceId: h.instanceId });
      if (!see(m)) break;
      travelled = dist + 0.02; o = h.point.clone().addScaledVector(dir, 0.02); left -= h.distance + 0.02;
    }
    return ev;
  }
  // Fire one round: aim from the view (origin, dir), fly from the muzzle to where the view was pointing.
  shoot(muzzle, origin, dir) {
    const aimEv = this.trace(origin, dir);
    const solid = aimEv.find((e) => !e.glass);
    const target = solid ? solid.point : origin.clone().addScaledVector(dir, 250);
    const bdir = target.clone().sub(muzzle);
    const len = bdir.length(); bdir.divideScalar(len || 1);
    const ev = this.trace(muzzle, bdir, len + 0.05);
    const end = ev.length && !ev[ev.length - 1].glass ? ev[ev.length - 1].point : muzzle.clone().addScaledVector(bdir, Math.max(len, 60));
    const total = muzzle.distanceTo(end);
    const head = this.take('streak', () => ribbon(this.T.streak, new THREE.Color(5, 3.6, 1.8), 1));
    const trail = this.take('trail', () => ribbon(this.T.trail, new THREE.Color(1.6, 1.25, 0.8), 0.5));
    this.shots.push({ from: muzzle.clone(), dir: bdir, total, t: 0, ev, next: 0, head, trail, fade: 0 });
    // Muzzle flash
    const f = this.take('flash', () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.T.flash, color: new THREE.Color(4, 3, 1.8), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false })); s.renderOrder = 13; s.name = '__fx'; return s; });
    f.position.copy(muzzle).addScaledVector(bdir, 0.04); f.scale.setScalar(rand(0.16, 0.24)); f.material.rotation = rand(0, Math.PI * 2); f.material.opacity = 1;
    this.flashes.push({ s: f, t: 0 });
    this.sparks.emit(muzzle, bdir, 4, { speed: 3, spread: 0.6, color: [3, 2.2, 1.1, 1], life: 0.08, gravity: 0 });
    this.v.markMotion(); this.v.requestRender();
  }
  take(kind, make) {
    const i = this.pool.findIndex((o) => o.userData.kind === kind);
    const o = i >= 0 ? this.pool.splice(i, 1)[0] : make();
    o.userData.kind = kind; o.visible = true; this.root.add(o); return o;
  }
  give(o) { o.visible = false; this.root.remove(o); this.pool.push(o); }

  impact(e, dir) {
    const m = e.material;
    // With damage on, the hit may break glass, dent a vehicle or dig a crater (damage.js).
    const r = this.damage?.enabled ? this.damage.hit(e, dir) : null;
    if (r?.gone) return; // the pane this round was aimed at is already gone
    if (!r && e.object.walker) e.object.walker.hurt(dir); // a walking figure reacts even with damage off
    this.onImpact?.(e, r);
    if (r?.broke || r?.blew) return; // nothing left there to mark
    if (e.glass) {
      this.addDecal(e, this.T.crack, rand(0.14, 0.22), { basic: true, opacity: 0.85 });
      this.sparks.emit(e.point, dir, 10, { speed: 2.5, spread: 0.5, color: [1.6, 1.8, 2, 1], life: 0.5 });
      return;
    }
    this.addDecal(e, this.T.hole, rand(0.05, 0.07));
    if (r?.car || r?.figure) return; // vehicles and figures make their own sparks and dust
    if ((m?.metalness ?? 0) > 0.5) this.sparks.emit(e.point, e.normal, 16, { speed: 4.5, spread: 0.85, color: [3.2, 2.2, 1.0, 1], life: 0.35 });
    else {
      const col = m?.color && !m.userData?.fastGlass ? m.color.clone().lerp(new THREE.Color(0.55, 0.52, 0.48), 0.45) : new THREE.Color(0.6, 0.58, 0.55);
      this.dust.emit(e.point, e.normal, 14, { speed: 1.6, spread: 0.7, color: [col.r, col.g, col.b, 0.75], life: 0.7, gravity: 3 });
      this.sparks.emit(e.point, e.normal, 3, { speed: 2.5, spread: 0.6, color: [2.4, 1.7, 0.9, 1], life: 0.12, gravity: 0 });
    }
  }
  addDecal(e, map, size, { basic = false, opacity = 1 } = {}) {
    if (e.object.isSkinnedMesh) return null; // moving figures: a mark would be left hanging in the air
    const up = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1));
    let geo;
    try { geo = decalGeometry(e.object, e.point, e.normal, up, size, size, Math.max(0.06, size)); } catch (err) { return; }
    const P = { map, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    const mat = basic ? new THREE.MeshBasicMaterial(P) : new THREE.MeshStandardMaterial({ ...P, roughness: 0.95, metalness: 0 });
    const d = new THREE.Mesh(geo, mat);
    d.renderOrder = 10; d.receiveShadow = true; d.userData.noAO = true; d.name = '__mark';
    d.userData.obj = e.object; d.userData.at = e.point.clone();
    this.root.add(d);
    this.holes.push({ mesh: d, t: 0, opacity });
    this.stick(d, e.object);
    // With damage on, marks stay until Repair (up to 400); otherwise they fade after 15 s.
    while (this.holes.length > (this.damage?.enabled ? MAX_KEPT : MAX_HOLES)) this.dropHole(0);
    return d;
  }
  // A mark is made in world space where its surface is now. From then on it keeps the same place on that surface:
  // each frame it takes the surface's movement since (its world matrix now, times the inverse of the one it had).
  // This also carries them when the damage effects knock a car about, since those move the car's own parts.
  stick(d, obj) {
    if (!obj) return;
    // On a placed object (a car, say) it goes with the whole object, whatever is done to its parts (driving
    // swaps a car's wheel parts for rigged copies).
    for (let p = obj; p; p = p.parent) if (p.userData?.prop) { obj = p; break; }
    obj.updateWorldMatrix(true, false);
    d.matrixAutoUpdate = false; d.updateMatrix();
    d.userData.stick = { obj, inv: obj.matrixWorld.clone().invert(), last: obj.matrixWorld.clone() };
  }
  followAll() {
    for (const list of [this.sprays, this.holes]) for (const s of list) {
      const st = s.mesh.userData.stick; if (!st) continue;
      const o = st.obj;
      let top = o; while (top.parent) top = top.parent;
      s.mesh.visible = top === this.v.scene; // hidden while what it was on is out of the scene (a placed object removed)
      if (!s.mesh.visible) continue;
      o.updateWorldMatrix(true, false);
      if (o.matrixWorld.equals(st.last)) continue;
      st.last.copy(o.matrixWorld);
      s.mesh.matrix.multiplyMatrices(o.matrixWorld, st.inv); s.mesh.matrixWorldNeedsUpdate = true;
    }
  }
  dropHole(i) { const h = this.holes.splice(i, 1)[0]; this.root.remove(h.mesh); h.mesh.geometry.dispose(); h.mesh.material.dispose(); }
  // Remove the marks matching a test (cracks on a pane that has just shattered, for example).
  dropMarks(test) { for (let i = this.holes.length - 1; i >= 0; i--) if (test(this.holes[i].mesh)) this.dropHole(i); this.v.requestRender(); }

  // Spray the logo on the surface in front, CS style. reachFrom: where the sprayer stands.
  spray(origin, dir, reachFrom, facing) {
    if (!this.sprayTex) return 'loading';
    const h = this.v.rayHit(origin, dir, 60);
    if (!h || h.object.isSkinnedMesh) return 'none';
    if (h.point.distanceTo(reachFrom) > 3.2) return 'far';
    const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate();
    if (n.dot(dir) > 0) n.negate();
    // Upright on walls; on floors and ceilings it reads from where you stand.
    const up = Math.abs(n.y) < 0.75 ? new THREE.Vector3(0, 1, 0) : facing.clone();
    const geo = decalGeometry(h.object, h.point, n, up, 1.0, 0.5, 0.3);
    const mat = new THREE.MeshStandardMaterial({ map: this.sprayTex, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness: 0.8, metalness: 0 });
    const d = new THREE.Mesh(geo, mat);
    d.renderOrder = 10; d.receiveShadow = true; d.userData.noAO = true; d.name = '__spray';
    this.root.add(d);
    this.stick(d, h.object);
    this.sprays.push({ mesh: d, t: 0 });
    while (this.sprays.length > MAX_SPRAYS) { const s = this.sprays.shift(); this.root.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
    this.lastSpray = h.point.clone();
    this.dust.emit(h.point.clone().addScaledVector(n, 0.05), n, 40, { speed: 0.6, spread: 1.0, color: [0.75, 0.8, 0.85, 0.35], life: 0.9, gravity: 0.4 });
    this.v.markMotion(); this.v.requestRender();
    return 'ok';
  }

  update(dt) {
    if (!dt) return;
    let active = false;
    const cam = this.v.camera.position;
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.t += dt;
      const d = Math.min(s.total, s.t * TRACER_SPEED);
      while (s.next < s.ev.length && s.ev[s.next].dist <= d + 1e-3) this.impact(s.ev[s.next++], s.dir);
      const headP = s.from.clone().addScaledVector(s.dir, d);
      if (d < s.total) {
        setRibbon(s.head, s.from.clone().addScaledVector(s.dir, Math.max(0, d - 2.2)), headP, 0.035, cam);
        setRibbon(s.trail, s.from, headP, 0.012, cam);
      } else {
        if (s.head) { this.give(s.head); s.head = null; }
        s.fade += dt;
        s.trail.material.opacity = 0.5 * Math.max(0, 1 - s.fade / 1.3);
        setRibbon(s.trail, s.from, headP, 0.012, cam);
        if (s.fade >= 1.3) { this.give(s.trail); s.trail.material.opacity = 0.5; this.shots.splice(i, 1); continue; }
      }
      active = true;
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]; f.t += dt;
      f.s.material.opacity = Math.max(0, 1 - f.t / 0.05);
      if (f.t > 0.05) { this.give(f.s); this.flashes.splice(i, 1); } else active = true;
    }
    const keep = this.damage?.enabled;
    for (let i = this.holes.length - 1; i >= 0; i--) {
      const h = this.holes[i]; if (keep) continue;
      h.t += dt;
      if (h.t > HOLE_LIFE) { this.dropHole(i); active = true; continue; }
      if (h.t > HOLE_LIFE - HOLE_FADE) { h.mesh.material.opacity = h.opacity * (HOLE_LIFE - h.t) / HOLE_FADE; active = true; }
    }
    for (const s of this.sprays) if (s.t < 0.35) { s.t += dt; s.mesh.material.opacity = Math.min(1, s.t / 0.35); active = true; }
    if (this.sparks.update(dt)) active = true;
    if (this.dust.update(dt)) active = true;
    if (active) { this.v.markMotion(); this.v.requestRender(); }
  }

  clear(all = false) {
    for (const s of this.shots) { if (s.head) this.give(s.head); s.trail.material.opacity = 0.5; this.give(s.trail); }
    for (const f of this.flashes) this.give(f.s);
    this.shots = []; this.flashes = [];
    while (this.holes.length) this.dropHole(0);
    if (all) this.clearSprays();
    this.sparks.clear(); this.dust.clear();
    this.v.requestRender();
  }
  clearSprays() {
    for (const s of this.sprays) { this.root.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
    this.sprays = [];
    this.v.requestRender();
  }
}
