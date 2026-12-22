import * as THREE from "three";
import type { Pt } from "@/lib/city";

type Vec3 = [number, number, number];

/**
 * What the page puts over the picture, in pixels: bars at the top, the side drawer or the bottom sheet.
 * (A phone has too little room left for the whole metro: there the southern end may lie under the controls.)
 */
function clearArea(width: number, height: number) {
  const phone = width < 768;
  return { left: phone ? 40 : 60, right: phone ? 45 : 465, top: phone ? 250 : 215, bottom: phone ? height * 0.35 : 240 };
}

/**
 * The camera for All: from over the bay, as close as it can be with every point in the clear part of the
 * screen. The metro is a long strip from north to south, so a wide screen looks across it and a phone along it.
 */
export function frameMetro(points: readonly Pt[], width: number, height: number, fov: number): { position: Vec3; target: Vec3 } {
  const wide = width > height;
  const back = new THREE.Vector3(...(wide ? [-0.95, 0.62, 0.34] : [-0.3, 1.7, 0.8])).normalize();
  const cam = new THREE.PerspectiveCamera(fov, width / height, 1, 200000);
  const clear = clearArea(width, height);
  const x0 = (clear.left / width) * 2 - 1, x1 = 1 - (clear.right / width) * 2;
  const y0 = (clear.bottom / height) * 2 - 1, y1 = 1 - (clear.top / height) * 2;
  const target = new THREE.Vector3();
  for (const [x, z] of points) target.add(new THREE.Vector3(x, 0, z).divideScalar(points.length));
  let distance = 30000;
  const p = new THREE.Vector3(), ray = new THREE.Raycaster(), hit = new THREE.Vector3(), mid = new THREE.Vector3();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  for (let i = 0; i < 14; i++) {
    cam.position.copy(target).addScaledVector(back, distance);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
    for (const [x, z] of points) {
      p.set(x, 0, z).project(cam);
      left = Math.min(left, p.x);
      right = Math.max(right, p.x);
      low = Math.min(low, p.y);
      high = Math.max(high, p.y);
    }
    // what now sits in the middle of the clear area should be the middle of the points
    const on = (x: number, y: number, out: THREE.Vector3) => {
      ray.setFromCamera(new THREE.Vector2(x, y), cam);
      return ray.ray.intersectPlane(floor, out);
    };
    if (on((left + right) / 2, (low + high) / 2, mid) && on((x0 + x1) / 2, (y0 + y1) / 2, hit)) target.add(mid.sub(hit).multiplyScalar(0.8)).setY(0);
    distance = THREE.MathUtils.clamp(distance * Math.max((right - left) / (x1 - x0), (high - low) / (y1 - y0)), 6000, 60000);
  }
  cam.position.copy(target).addScaledVector(back, distance);
  return { position: cam.position.toArray(), target: target.toArray() };
}
