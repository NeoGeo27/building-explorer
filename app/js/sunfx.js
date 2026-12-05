// The sun you can see: a bright disc with a glow in the sky (hidden by anything in front of it), the same sun in
// the reflection map (so glass, chrome and water reflect a real sun, sharp on smooth surfaces and spread on rough
// ones), and a lens flare when the camera looks towards it.
//
// The disc is drawn at the far end of the depth range, just in front of the sky, so buildings and trees cover it.
// Its HDR brightness feeds the bloom. In the reflection map the sun is a small, very bright disc: it shows in
// mirror-like reflections but adds almost no light overall (the sunlight itself stays the directional light).
// The flare is drawn in the final grade pass; how much of the sun is visible is measured with a few rays
// towards it, so it fades as the sun slips behind a roof or a tree.
import * as THREE from 'three';

const DISC = 0.8, GLOW = 7; // disc and glow radius, degrees (the disc is drawn a little over life size,
// which reads better on screen than the half-degree the real sun subtends)
const deg = THREE.MathUtils.degToRad;
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);

export class SunFX {
  constructor(viewer) {
    this.v = viewer; this.vis = 0; this.flare = 0;
    viewer.bgSky.material.uniforms.sunDisk.value = 0; // the sky model's own (tiny) disc is replaced by ours
    // Sky disc: a camera-facing quad around the sun's direction, pushed to the far plane.
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uDir: { value: new THREE.Vector3(0, 1, 0) }, uSize: { value: Math.tan(deg(GLOW)) }, uDisc: { value: DISC / GLOW }, uColor: { value: new THREE.Color() }, uVis: { value: 0 } },
      vertexShader: `uniform vec3 uDir; uniform float uSize; varying vec2 vQ;
        void main(){ vQ = position.xy;
          vec4 c = viewMatrix * vec4(cameraPosition + uDir * 100.0, 1.0);
          c.xy += position.xy * uSize * 100.0;
          gl_Position = projectionMatrix * c; gl_Position.z = gl_Position.w * 0.99999; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uVis, uDisc; varying vec2 vQ;
        void main(){ float r = length(vQ);
          if (r > 1.0) discard;
          float disc = 1.0 - smoothstep(uDisc * 0.82, uDisc, r);
          float glow = exp(-r * 14.0) * 0.9 + exp(-r * 5.0) * 0.12 + (1.0 - r) * 0.02;
          vec3 c = uColor * (disc * 14.0 + glow) * uVis;
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.disc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    Object.assign(this.disc, { name: '__sundisc', frustumCulled: false, renderOrder: -1 });
    this.disc.userData.noAO = true; this.disc.raycast = () => {};
    viewer.scene.add(this.disc);
    // The same sun in the reflection map.
    // A round disc (very bright) with a faint glow round it, so it stays round at the reflection map's resolution.
    this.envSun = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color() }, uK: { value: 0 } },
      vertexShader: 'varying vec2 vQ; void main(){ vQ = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uK; varying vec2 vQ; void main(){ float r = length(vQ); if (r > 1.0) discard; float core = 1.0 - smoothstep(0.26, 0.36, r); float halo = exp(-r * 5.0) * (1.0 - r); gl_FragColor = vec4(uColor * (core * uK + halo * 1.5), 1.0); }',
    }));
    this.envSun.name = '__envsun';
    viewer.envScene.add(this.envSun);
    viewer.addEventListener('sun', () => this.onSun());
    viewer.addEventListener('beforeRender', (e) => this.update(e.detail.dt));
    this.rays = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.onSun();
  }

  // Sun moved or changed colour: place the disc and the reflected sun.
  onSun() {
    const V = this.v, S = V.S, dir = V.sunDir; if (!dir) return;
    const sky = S.env.mode === 'sky';
    const elD = THREE.MathUtils.radToDeg(V.sunEl || 0);
    // Seen through the air: fades at the horizon, behind overcast, and partly behind cloud cover.
    this.vis = sky ? smooth(-0.6, 3, elD) * (1 - 0.95 * S.sun.cloud) * (1 - 0.55 * (S.sky.clouds || 0)) : 0;
    const col = this.mat.uniforms.uColor.value.copy(V.sun.color);
    const m = Math.max(col.r, col.g, col.b) || 1; col.multiplyScalar(1 / m);
    this.mat.uniforms.uDir.value.copy(dir);
    this.mat.uniforms.uVis.value = this.vis;
    // Reflection map: a small disc (about 1.6° across, inside a soft glow) at the edge of the env scene, very bright.
    const R = 45, r = R * Math.tan(deg(2.4));
    this.envSun.position.copy(dir).multiplyScalar(R); this.envSun.lookAt(0, 0, 0); this.envSun.scale.setScalar(r);
    this.envSun.material.uniforms.uColor.value.copy(col).multiplyScalar(this.vis * S.sun.intensity);
    this.envSun.material.uniforms.uK.value = 45;
    this.envSun.visible = this.vis > 0.01;
    this.flareCol = col.clone();
  }

  update(dt) {
    const V = this.v, S = V.S, u = V.lens?.uniforms; if (!u || !V.sunDir) return;
    const show = this.vis > 0.01 && V.sky.visible;
    this.disc.visible = show;
    let target = 0;
    this.nearTarget = 0;
    const cam = V.camera, dir = V.sunDir;
    if (show && S.fx.flare !== false) {
      const p = cam.position.clone().addScaledVector(dir, 100).project(cam);
      const fwd = cam.getWorldDirection(new THREE.Vector3());
      const facing = fwd.dot(dir);
      if (facing > 0) {
        u.flarePos.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
        const off = Math.max(Math.abs(p.x), Math.abs(p.y));
        const edge = 1 - smooth(1.0, 1.4, off);
        // Separately from that: how much the disc is actually in the picture rather than just off its edge.
        // Full while it is comfortably inside the frame, gone by the time it has left. The dramatic half of
        // the flare rides on this, so a sun behind the camera's shoulder stays a quiet glow.
        this.nearTarget = (1 - smooth(0.72, 1.12, off)) * Math.min(1, facing * 3);
        if (edge > 0) {
          // How much of the sun is in sight: five rays over the disc.
          const up = Math.abs(dir.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
          const a = new THREE.Vector3().crossVectors(dir, up).normalize(), b = new THREE.Vector3().crossVectors(dir, a);
          const k = Math.tan(deg(DISC * 1.4));
          const offs = [[0, 0], [k, 0], [-k, 0], [0, k], [0, -k]];
          let clear = 0;
          for (const [x, y] of offs) {
            const d = this.rays[0].copy(dir).addScaledVector(a, x).addScaledVector(b, y).normalize();
            if (!V.rayHit(cam.position, d, 3000)) clear++;
          }
          target = this.vis * edge * (clear / offs.length) * Math.min(1, facing * 3);
        }
      }
    }
    // Ease in and out (renders are on demand, so keep asking for frames until it settles).
    const k = dt > 0 ? Math.min(1, dt * 9) : 1;
    this.flare += (target - this.flare) * k;
    if (Math.abs(target - this.flare) > 0.004) V.requestRender();
    else this.flare = target;
    u.flareVis.value = this.flare;
    // Eased on the same clock as the flare itself, so coming round a corner into the sun ramps rather than snaps.
    this.near = (this.near || 0) + ((this.nearTarget || 0) - (this.near || 0)) * k;
    if (Math.abs((this.nearTarget || 0) - this.near) > 0.004) V.requestRender(); else this.near = this.nearTarget || 0;
    u.flareNear.value = this.near * (target > 0 ? 1 : 0.0);
    u.flareStr.value = S.fx.flareStrength ?? 1;
    if (this.flareCol) u.flareCol.value.copy(this.flareCol);
  }
}
