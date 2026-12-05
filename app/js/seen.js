// Is anything that moves worth redrawing for?
//
// A still picture is refined by drawing it again and again with the sampling shifted a little and averaging the
// results: that is what takes the grain out of the ambient occlusion, the dither out of the reflections and the
// colour bleed, and the stair-steps off every edge. Anything that reports itself as animating turns all of that
// off, for the whole image, for as long as it lasts.
//
// So a figure pacing in a room you are not looking at, or a cat asleep round the back, costs every surface on
// screen its refinement - and since a building usually has somebody in it, the refinement never ran at all. The
// birds already ask this question of themselves before asking for frames. This is the same question, for
// everything else that moves: can it actually be seen, or is it close enough to be about to be?
import * as THREE from 'three';

const _frustum = new THREE.Frustum(), _m = new THREE.Matrix4(), _sphere = new THREE.Sphere(), _p = new THREE.Vector3();

// things: world positions, or objects to take the world position of - a figure hangs off the model, so its own
// position is in the model's frame and means nothing next to the camera's. radius: how big the thing is, so one
// just off the edge of the screen still counts. near: close enough to step into view before frames are asked
// for again, since nothing moves while no frames are drawn.
export function anySeen(camera, things, radius = 1.2, far = 80, near = 12) {
  if (!things || !things.length) return false;
  _frustum.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const far2 = far * far, near2 = near * near;
  for (const t of things) {
    if (!t) continue;
    const p = t.isObject3D ? t.getWorldPosition(_p) : t;
    const d2 = p.distanceToSquared(camera.position);
    if (d2 < near2) return true;
    if (d2 > far2) continue;
    _sphere.set(p, radius);
    if (_frustum.intersectsSphere(_sphere)) return true;
  }
  return false;
}
