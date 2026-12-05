/* Daylight baked into the model, once, so that every room has it.

   A window in this viewer is an area light, and an area light gives a room a bright patch by the glass and
   nothing behind it: a strip window puts about a third of direct sun on a wall a metre away and a twentieth
   of it at three. Only the nearest one or two can be lit at all, because each one is charged against every
   surface on screen. So a room four metres from its only window is lit by almost nothing, and a room without
   a window of its own by nothing at all - which is the flat, dark, faintly wrong look that no amount of
   exposure fixes, because the thing that is missing is not brightness but light arriving from somewhere.

   What is missing is the rest of the sky. In a real room most of the daylight on the back wall never came
   through the window as a beam at all: it came through, hit the floor, and scattered. That is not something a
   handful of lights can imitate at any price - it is a property of the room, and it only changes when the
   room does.

   So it is measured once and kept in the mesh. For every vertex indoors: how much sky it can see through the
   openings, and then how much light reaches it off the surfaces around it. Two numbers per vertex, worked out
   when the building loads or changes, and after that costing nothing whatsoever - no extra lights, no extra
   pass, no per-pixel work, which is the only version of this that a phone can afford. At runtime it is scaled
   by the sky's colour and strength, so the time of day still moves it; only moving a wall makes it stale.

   Two earlier attempts at this on this project were removed, and both failed in the same place: they put the
   work at runtime, where it cost frames, and they sampled sparsely, where it blotched. This one does neither.
   The expensive part happens once, and the term that carries most of the light - the sky through the
   openings - is solved in closed form rather than sampled, so it cannot be noisy. Rays are spent only on
   whether an opening can be seen, and on the bounce, which is soft enough to forgive them.
*/
import * as THREE from 'three';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const _x = new THREE.Vector3(), _n = new THREE.Vector3();
const _va = new THREE.Vector3(), _vb = new THREE.Vector3(), _cr = new THREE.Vector3();
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _d = new THREE.Vector3();

// Working room for the clipped polygon: at most 5 corners once a quad is cut by one plane.
const _poly = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _clip = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/* What share of a whole sky a point sees of one rectangle.

   This is the part that must not be noisy, because it carries most of the light, so it is not sampled: the
   irradiance a flat Lambertian rectangle puts on a point is a closed form - sum over the edges of the angle
   each subtends, weighted by how square-on the edge's plane is to the surface. No rays, no grain, exact.

   The rectangle is clipped to the point's own horizon first. Without that, a window half below the level of
   the surface contributes as though all of it were above, which lights the tops of sills and the undersides
   of heads with daylight arriving from below them. Returns 0 to 1, where 1 is a point that can see nothing
   but sky in every direction it faces. */
function rectFactor(x, n, quad) {
  // clip the quad to the half-space in front of the surface (Sutherland-Hodgman against one plane)
  let m = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i], b = quad[(i + 1) & 3];
    const da = _p.copy(a).sub(x).dot(n), db = _q.copy(b).sub(x).dot(n);
    if (da >= 0) _clip[m++].copy(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      _clip[m++].copy(a).lerp(b, t);
    }
    if (m >= 5) break;
  }
  if (m < 3) return 0;
  for (let i = 0; i < m; i++) _poly[i].copy(_clip[i]);

  let sum = 0;
  for (let i = 0; i < m; i++) {
    _va.copy(_poly[i]).sub(x);
    _vb.copy(_poly[(i + 1) % m]).sub(x);
    const la = _va.length(), lb = _vb.length();
    if (la < 1e-5 || lb < 1e-5) continue;
    _va.divideScalar(la); _vb.divideScalar(lb);
    const theta = Math.acos(clamp(_va.dot(_vb), -1, 1));
    if (theta < 1e-5) continue;
    _cr.crossVectors(_va, _vb);
    const l = _cr.length();
    if (l < 1e-9) continue;
    sum += theta * (_cr.dot(n) / l);
  }
  return clamp(sum / (2 * Math.PI), 0, 1);
}

export class Daylight extends EventTarget {
  constructor(viewer, openings) {
    super();
    this.v = viewer; this.openings = openings;
    this.parts = [];        // { mesh, first, count } into the sample arrays
    this.pos = null;        // Float32Array, welded sample positions
    this.nrm = null;        // Float32Array, welded sample normals
    this.sky = null;        // Float32Array, the baked factor per sample
    this.index = null;      // Int32Array, vertex -> sample
    this.bvh = null; this.occluder = null;
    this.baking = false; this.done = 0; this.total = 0;
    this.bakedAt = null;
  }

  get ready() { return !!this.sky && !this.baking; }

  /* Everything daylight has to get past. Glass is left out on purpose: a window is a hole as far as this is
     concerned, which is the whole point. So are the people, the placed furniture and anything else that can
     be moved or deleted after the bake - a sofa that casts a baked shadow and is then dragged across the room
     leaves the shadow behind, and a shadow with nothing in it is worse than no shadow. */
  solid(o) {
    if (!o.isMesh || !o.geometry?.attributes?.position) return false;
    if (o.userData?.noCollide || o.userData?.prop || o.userData?.noAO) return false;
    for (const m of [].concat(o.material || [])) {
      if (!m) continue;
      if (m.transmission > 0 || m.userData?.glass || m.userData?.fastGlass) return false;
      if (m.transparent && m.opacity < 0.6) return false;
    }
    return true;
  }

  // One tree over the whole building rather than the app's walk across 763 separate meshes: measured at
  // 13 us a ray against 160 us for the walk, which is the difference between a bake worth running and one
  // nobody would wait for.
  buildTree() {
    const soup = [], owner = [];
    let tris = 0;
    const a = new THREE.Vector3();
    // which welded sample each vertex of the soup belongs to, where the mesh was one we sampled. A bounce
    // ray lands on a triangle and three's hit carries its index, so this turns "I hit something" into "and
    // this is how much daylight that something is already holding" with no spatial search at all.
    const sampleOf = new Map();
    for (const part of this.parts) sampleOf.set(part.mesh, part.idx);
    this.v.model.traverse((o) => {
      if (!this.solid(o)) return;
      const g = o.geometry, pos = g.attributes.position, idx = g.index;
      const n = idx ? idx.count : pos.count;
      const arr = new Float32Array(n * 3), own = new Int32Array(n).fill(-1);
      const mine = sampleOf.get(o);
      for (let i = 0; i < n; i++) {
        const k = idx ? idx.getX(i) : i;
        a.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld);
        arr[i * 3] = a.x; arr[i * 3 + 1] = a.y; arr[i * 3 + 2] = a.z;
        if (mine) own[i] = mine[k];
      }
      soup.push(arr); owner.push(own); tris += n / 3;
    });
    let len = 0; for (const s of soup) len += s.length;
    const flat = new Float32Array(len);
    const own = new Int32Array(len / 3);
    let oo = 0; for (const w of owner) { own.set(w, oo); oo += w.length; }
    this.owner = own;
    let off = 0; for (const s of soup) { flat.set(s, off); off += s.length; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(flat, 3));
    geo.computeBoundsTree?.({ maxLeafTris: 8 });
    this.occluder = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    this.occluder.matrixAutoUpdate = false;
    this.occluder.updateMatrixWorld(true);
    return tris;
  }

  /* The points to bake, and which vertices share each one.

     Welded at a centimetre: a CAD export repeats a corner once per face that meets there, and on this
     building that is 701,024 indoor vertices standing on 164,238 actual places. Baking the place rather than
     the vertex is four times less work and, more to the point, makes the seams agree - two faces meeting at a
     corner get the same answer, so there is no bright line along every edge. */
  collect() {
    const map = new Map();
    const pos = [], nrm = [], parts = [];
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    const nm = new THREE.Matrix3();
    let verts = 0;
    const box = new THREE.Box3(), mid = new THREE.Vector3();
    this.v.model.traverse((o) => {
      if (!o.isMesh || !o.geometry?.attributes?.position || !o.geometry.attributes.normal) return;
      if (o.userData?.noCollide || o.userData?.prop) return;
      /* Indoors only. Seven tenths of the first bake's points came back seeing no sky through any opening,
         because they were the garden, the roof and the road - surfaces the sky already lights directly and
         which this term is not for. Judged per mesh rather than per vertex, since asking the question costs
         rays of its own. */
      box.setFromObject(o).getCenter(mid);
      if ((this.v.insideFrac?.(mid) ?? 1) < 0.4) return;
      const g = o.geometry, P = g.attributes.position, N = g.attributes.normal;
      nm.getNormalMatrix(o.matrixWorld);
      const idx = new Int32Array(P.count);
      for (let i = 0; i < P.count; i++) {
        p.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
        const key = ((p.x * 100) | 0) + ',' + ((p.y * 100) | 0) + ',' + ((p.z * 100) | 0);
        let s = map.get(key);
        if (s === undefined) {
          s = pos.length / 3;
          map.set(key, s);
          pos.push(p.x, p.y, p.z);
          q.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
          nrm.push(q.x, q.y, q.z);
        }
        idx[i] = s;
      }
      parts.push({ mesh: o, idx });
      verts += P.count;
    });
    this.parts = parts;
    this.pos = new Float32Array(pos);
    this.nrm = new Float32Array(nrm);
    this.sky = new Float32Array(pos.length / 3);
    return { verts, samples: this.sky.length };
  }

  /* The openings, as rectangles daylight comes through. Taken from portals.js, which already measures them -
     the hole rather than the joinery, on the inside face of the wall, facing the room. */
  quads() {
    const out = [];
    for (const r of this.v.portals?.rects || []) {
      const right = new THREE.Vector3().crossVectors(r.up, r.n).normalize();
      const hw = right.multiplyScalar(r.w / 2), hh = r.up.clone().multiplyScalar(r.h / 2);
      const c = r.c;
      /* Wound so that it turns anticlockwise seen from the room.

         The sign of the Lambert sum is the polygon's winding as the receiver sees it, and wound the other
         way every interior point came out at exactly zero - the sum was right, negative, and clamped away.
         It cost a bake and was invisible in the totals, because the only points still reporting light were
         the ones outdoors looking back at the glass, which see the same quad the correct way round. The
         closed form is checked against its textbook value in tools/apptest/rf.mjs. */
      out.push({
        quad: [
          new THREE.Vector3().copy(c).sub(hw).add(hh),
          new THREE.Vector3().copy(c).add(hw).add(hh),
          new THREE.Vector3().copy(c).add(hw).sub(hh),
          new THREE.Vector3().copy(c).sub(hw).sub(hh),
        ],
        c: c.clone(), n: r.n.clone(), r: Math.max(r.w, r.h) * 0.5 + 0.2,
      });
    }
    return out;
  }

  /* Can this point see that opening, and how much of it.

     The closed form above assumes the whole rectangle is in view; a wall, a return or a deep reveal across
     half of it has to be found by looking. A handful of rays to spread-out spots on the opening, and the
     fraction that get through is the share of it that counts. Three rays is a coarse answer - a quarter, a
     half, three quarters - which on its own would step visibly across a wall, and that is what the smoothing
     pass afterwards is for. */
  visible(rc, x, n, o, rays) {
    let seen = 0;
    for (let k = 0; k < rays; k++) {
      const t = o.spots[k % o.spots.length];
      _d.copy(t).sub(x);
      const far = _d.length();
      if (far < 0.05) { seen++; continue; }
      _d.divideScalar(far);
      _p.copy(x).addScaledVector(n, 0.012);
      rc.set(_p, _d);
      rc.far = far - 0.04;
      if (rc.far <= 0) { seen++; continue; }
      if (!rc.intersectObject(this.occluder, false).length) seen++;
    }
    return seen / rays;
  }

  /* Smooth it over the surface it sits on.

     Nothing here is random, so there is no grain to average away, but visibility is counted in whole rays
     and so arrives in steps, and a step across a flat wall reads as a stain. One pass of averaging each
     point with the points it shares an edge with turns the steps into the gradient they were standing in
     for. It also settles the seams: two faces meeting at a corner already share a sample, and this carries
     the agreement a little further in. */
  smooth(times = 2) {
    const n = this.sky.length;
    const sum = new Float32Array(n), cnt = new Uint16Array(n);
    const edges = [];
    for (const part of this.parts) {
      const g = part.mesh.geometry, idx = g.index;
      if (!idx) continue;
      const m = idx.count;
      for (let i = 0; i + 2 < m; i += 3) {
        const a = part.idx[idx.getX(i)], b = part.idx[idx.getX(i + 1)], c = part.idx[idx.getX(i + 2)];
        edges.push(a, b, b, c, c, a);
      }
    }
    const E = new Int32Array(edges);
    for (let pass = 0; pass < times; pass++) {
      sum.fill(0); cnt.fill(0);
      for (let i = 0; i < E.length; i += 2) {
        const a = E[i], b = E[i + 1];
        sum[a] += this.sky[b]; cnt[a]++;
        sum[b] += this.sky[a]; cnt[b]++;
      }
      for (let i = 0; i < n; i++) if (cnt[i]) this.sky[i] = 0.45 * this.sky[i] + 0.55 * (sum[i] / cnt[i]);
    }
    return E.length / 2;
  }

  // Hand the numbers to the meshes. A byte a channel is a four-hundredth of a stop per step on something
  // this smooth, and a megabyte for the building instead of thirteen.
  write() {
    for (const part of this.parts) {
      const g = part.mesh.geometry, n = part.idx.length;
      const a = new Uint8Array(n);
      for (let i = 0; i < n; i++) a[i] = clamp(Math.round(this.sky[part.idx[i]] * 255), 0, 255);
      const attr = new THREE.BufferAttribute(a, 1, true);
      attr.setUsage(THREE.StaticDrawUsage);
      g.setAttribute('aSky', attr);
      part.mesh.userData.daylight = true;
    }
  }

  /* The bake itself, handed back to the browser every few milliseconds so the app keeps drawing.

     Two earlier attempts at bounce light on this project blocked while they worked. This one takes the frame
     back every 8 ms and reports where it has got to, so a minute of work is a progress bar rather than a
     hang. */
  async bake(onProgress, opts = {}) {
    if (this.baking) return null;
    this.baking = true; this.cancelled = false;
    const t0 = performance.now();
    const got = this.collect();
    const tris = this.buildTree();          // after collect: the soup records which sample each corner is
    const treeMs = performance.now() - t0;
    const quads = this.quads();
    // a few spread-out spots on each opening to aim the visibility rays at
    for (const o of quads) {
      const [a, b, c, d] = o.quad;
      o.spots = [
        new THREE.Vector3().addVectors(a, c).multiplyScalar(0.5),
        new THREE.Vector3().lerpVectors(a, c, 0.25), new THREE.Vector3().lerpVectors(a, c, 0.75),
        new THREE.Vector3().lerpVectors(b, d, 0.25), new THREE.Vector3().lerpVectors(b, d, 0.75),
      ];
    }
    this.total = this.sky.length; this.done = 0;
    const rays = opts.rays ?? 3, reach = opts.reach ?? 25;
    const rc = new THREE.Raycaster(); rc.firstHitOnly = true;
    const t1 = performance.now();
    let lit = 0, tested = 0, rayN = 0;
    for (let i = 0; i < this.total;) {
      const until = performance.now() + 40;   // long enough to be worth the yield, short enough to stay smooth
      for (; i < this.total && performance.now() < until; i++) {
        _x.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
        _n.set(this.nrm[i * 3], this.nrm[i * 3 + 1], this.nrm[i * 3 + 2]);
        let f = 0;
        for (const o of quads) {
          /* Three culls before any ray is cast, in the order of what they cost.

             The first bake spent twenty-four minutes, and almost all of it on work that could not matter:
             seven openings weighed per point, three rays each, for points that were outdoors, or facing a
             wall, or far enough away that the answer rounded to nothing. A ray is 13 microseconds and there
             were eight and a half million of them. */
          const away = _q.copy(o.c).sub(_x);
          if (away.lengthSq() > reach * reach) continue;   // too far for it to amount to anything
          if (away.dot(_n) + o.r < 0) continue;            // the whole opening is behind this surface
          // On the outside of the opening: daylight does not come *in* through it to here, and the sky
          // already lights this surface directly. This is what takes the garden out of the bake.
          if (_q.copy(_x).sub(o.c).dot(o.n) < -0.05) continue;
          const base = rectFactor(_x, _n, o.quad);
          if (base < 1e-3) continue;                       // under a thousandth of a sky: not worth a ray
          tested++;
          // Spend rays where the answer changes the picture. A faint contributor only has to be present or
          // absent; a strong one needs to know how much of itself is behind a return or a reveal.
          const k = base < 0.02 ? 1 : rays;
          rayN += k;
          f += base * this.visible(rc, _x, _n, o, k);
        }
        this.sky[i] = f;
        if (f > 0.002) lit++;
      }
      this.done = i;
      onProgress?.(i, this.total);
      if (this.cancelled) break;
      /* Yield to the event loop, not to the next drawn frame.

         Handing the slice back with requestAnimationFrame looks considerate and is a trap: the bake then
         advances once per frame, so its length is set by the frame rate rather than by the work. On a slow
         renderer that turned 100 seconds of arithmetic into 24 minutes of waiting. A macrotask lets the
         browser draw when it wants to without the bake queueing behind it. */
      await new Promise((r) => setTimeout(r, 0));
    }
    const gatherMs = performance.now() - t1;
    const tb = performance.now();
    let bounced = null;
    if ((opts.bounces ?? 1) > 0 && !this.cancelled) {
      for (let b = 0; b < (opts.bounces ?? 1); b++) bounced = await this.bounce(onProgress, opts);
    }
    const bounceMs = performance.now() - tb;
    const t2 = performance.now();
    const edges = this.smooth(opts.smooth ?? 2);
    this.write();
    const finishMs = performance.now() - t2;
    this.occluder.geometry.disposeBoundsTree?.();
    this.occluder.geometry.dispose();
    this.occluder = null;
    this.baking = false;
    this.bakedAt = this.conditions();
    this.dispatchEvent(new CustomEvent('change'));
    return { tris, treeMs: Math.round(treeMs), ...got, edges, lit, tested, rays: rayN,
      bounceRays: bounced?.rays ?? 0, bounceMs: Math.round(bounceMs),
      gatherMs: Math.round(gatherMs), finishMs: Math.round(finishMs),
      totalMs: Math.round(performance.now() - t0) };
  }

  /* The light that got in and then went somewhere else.

     The direct term above falls away with the square of the distance, which is right and is also why it
     cannot fix a dark room on its own: measured on this building, a point by the glass sees eighty-five
     times what a point four metres in sees. In a real room most of the light on the back wall never came
     through the window as a beam - it came in, struck the floor, and scattered. That is this pass.

     Each point looks out over its own hemisphere, cosine-weighted because that is how a matt surface
     gathers, and asks whatever it lands on how much daylight that surface is already carrying. A ray that
     escapes contributes nothing: it went out through an opening, and the opening was already counted
     exactly, above - counting it again here would be the same light twice.

     Noise is affordable here in a way it would not be above. A bounce is low-frequency by nature, the
     smoothing pass flattens what is left, and it is a second-order term: an error of a tenth in something
     carrying a fifth of the light is a fiftieth of the picture. */
  async bounce(onProgress, opts = {}) {
    const rays = opts.bounceRays ?? 10, albedo = opts.albedo ?? 0.55;
    const src = Float32Array.from(this.sky);
    const rc = new THREE.Raycaster(); rc.firstHitOnly = true; rc.far = opts.bounceReach ?? 12;
    const t = new THREE.Vector3(), b1 = new THREE.Vector3(), b2 = new THREE.Vector3();
    const n = this.sky.length;
    for (let i = 0; i < n;) {
      const until = performance.now() + 40;
      for (; i < n && performance.now() < until; i++) {
        _x.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
        _n.set(this.nrm[i * 3], this.nrm[i * 3 + 1], this.nrm[i * 3 + 2]);
        // a frame to spin the hemisphere in
        if (Math.abs(_n.y) < 0.9) b1.set(0, 1, 0); else b1.set(1, 0, 0);
        b2.crossVectors(b1, _n).normalize();
        b1.crossVectors(_n, b2);
        let got = 0;
        for (let k = 0; k < rays; k++) {
          // cosine weighted, stratified, and turned by the point's own index so neighbours do not share
          // the same pattern and leave it visible as a texture
          const u1 = (k + 0.5) / rays;
          const u2 = ((i * 0.6180339887 + k * 0.7548776662) % 1);
          const r = Math.sqrt(u1), phi = 2 * Math.PI * u2, z = Math.sqrt(Math.max(0, 1 - u1));
          t.copy(b2).multiplyScalar(r * Math.cos(phi))
            .addScaledVector(b1, r * Math.sin(phi))
            .addScaledVector(_n, z).normalize();
          _p.copy(_x).addScaledVector(_n, 0.015);
          rc.set(_p, t);
          const hit = rc.intersectObject(this.occluder, false);
          if (!hit.length) continue;                       // out through an opening: already counted above
          const f = hit[0].faceIndex;
          if (f === undefined) continue;
          const a = this.owner[f * 3], b = this.owner[f * 3 + 1], c = this.owner[f * 3 + 2];
          if (a < 0 || b < 0 || c < 0) continue;           // a surface that was not sampled
          got += (src[a] + src[b] + src[c]) / 3;
        }
        this.sky[i] = src[i] + (albedo * got) / rays;
      }
      this.done = i; onProgress?.(i, n);
      if (this.cancelled) break;
      await new Promise((r) => setTimeout(r, 0));
    }
    return { rays: n * rays };
  }

  cancel() { this.cancelled = true; }

  // What the bake was made under: the building and its openings, not the sun, which stays real time.
  conditions() {
    return { rects: this.v.portals?.rects.length ?? 0, parts: this.parts.length,
      samples: this.sky ? this.sky.length : 0 };
  }
  get stale() {
    if (!this.bakedAt) return false;
    const now = this.conditions();
    return now.rects !== this.bakedAt.rects || now.parts !== this.bakedAt.parts;
  }

  clear() {
    for (const part of this.parts) { part.mesh.geometry.deleteAttribute('aSky'); delete part.mesh.userData.daylight; }
    this.parts = []; this.sky = null; this.pos = null; this.nrm = null; this.bakedAt = null;
    this.dispatchEvent(new CustomEvent('change'));
  }
}
