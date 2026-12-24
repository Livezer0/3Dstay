"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { atmosphere } from "./atmosphere";

/** Places in the picture that are measured (-1 to 1 across and up), most of them low, as phones do outdoors. */
const POINTS: readonly (readonly [number, number])[] = [[0, 0], [-0.55, -0.2], [0.55, -0.2], [0, -0.55], [-0.5, -0.7], [0.5, -0.7], [-0.4, 0.35], [0.4, 0.35]];
/** Share of the picture that lies in the shade in an ordinary view from the air: exposed as it is. */
const USUAL_SHADE = 0.4;
/** How much brighter the picture gets when all of it lies in the shade: down in a street between towers, and from the air. */
const MOST: readonly [number, number] = [2.2, 1.12];
const EVERY_S = 0.35;

/**
 * A camera opens up in the shade. Down in a street between towers everything is out of the sun, and without this
 * the picture is far too dark. Instead of reading the frame back from the graphics card, which stalls it, a few
 * points of the view are tested against the sun: rays into the buildings' bounds tree cost microseconds.
 */
export default function AutoExposure() {
  const { gl, scene } = useThree();
  const ray = useMemo(() => {
    const r = new THREE.Raycaster();
    r.firstHitOnly = true;
    return r;
  }, []);
  const state = useRef({ wait: 0, goal: 1 });
  useEffect(() => () => {
    expose(gl, 1);
  }, [gl]);
  useFrame(({ camera }, dt) => {
    const s = state.current;
    s.wait -= dt;
    if (s.wait <= 0) {
      s.wait = EVERY_S;
      s.goal = 1;
      const city = scene.getObjectByName("Buildings")?.parent;
      const day = 1 - Math.min(1, atmosphere.uNight.value * 1.6);
      if (city && day > 0.05) {
        const sun = atmosphere.uSunDir.value;
        const at = new THREE.Vector2(), dir = new THREE.Vector3();
        let shade = 0, seen = 0;
        for (const [x, y] of POINTS) {
          ray.setFromCamera(at.set(x, y), camera);
          dir.copy(ray.ray.direction);
          const hit = ray.intersectObject(city, true)[0];
          // the ground is not in the bounds tree: taken as level, two metres under a low camera
          const floor = dir.y < -0.01 ? Math.max(2, camera.position.y) / -dir.y : Infinity;
          const far = Math.min(hit?.distance ?? Infinity, floor);
          if (far > 2500) continue;
          seen++;
          const p = camera.position.clone().addScaledVector(dir, far * 0.998);
          const n = hit && hit.distance <= floor && hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
          if (n.dot(sun) <= 0.02) shade++;
          else {
            ray.set(p.addScaledVector(n, 0.4), sun);
            if (ray.intersectObject(city, true).length > 0) shade++;
          }
        }
        const most = THREE.MathUtils.lerp(...MOST, THREE.MathUtils.smoothstep(camera.position.y, 20, 160));
        if (seen > 2) s.goal = 1 + (most - 1) * Math.max(0, (shade / seen - USUAL_SHADE) / (1 - USUAL_SHADE)) * day;
      }
    }
    expose(gl, THREE.MathUtils.lerp(gl.toneMappingExposure, s.goal, Math.min(1, dt * 2.5)));
  });
  return null;
}

function expose(gl: THREE.WebGLRenderer, to: number) {
  gl.toneMappingExposure = to;
}
