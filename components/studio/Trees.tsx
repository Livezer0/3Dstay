"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import type { Ground } from "./ground";
import { leafAtlas, OLIVE, TREE_KINDS, treeGeometry } from "./treeGeometry";

/** Leafy models are drawn within this distance of the camera, and for at most this many trees of a kind. */
const NEAR_M = 190;
const NEAR_MAX = 450;
/** The far trees are drawn in square tiles of this size. */
const TILE_M = 900;

/**
 * Every tree of a district. The far version of all of them is instanced meshes per kind; the few hundred
 * nearest the camera are drawn as leafy models instead (a second instanced mesh, refilled as the camera
 * moves), and the shader leaves those out of the far mesh.
 * With `reach`, tiles further than that many metres from the camera are not drawn.
 * `trees` is the flat list from <slug>.scene.json: x, z, kind, crown radius, height, in decimetres.
 */
export default function Trees({ trees, ground, detailed = true, reach = Infinity }: { trees: number[]; ground: Ground; detailed?: boolean; reach?: number }) {
  const own = useMemo(
    () => ({ uNearAt: { value: new THREE.Vector4(0, 0, 0, -1) } }),
    [],
  );

  const set = useMemo(() => {
    const byKind: number[][] = TREE_KINDS.map(() => []);
    for (let i = 0; i + 4 < trees.length; i += 5) byKind[trees[i + 2]]?.push(i);
    const mats = [leafMaterial(own, false), leafMaterial(own, true)] as const;
    const depth = depthMaterial();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    const group = new THREE.Group();
    const farMeshes: THREE.InstancedMesh[] = [];
    const kinds = byKind.flatMap((list, kind) => {
      if (!list.length) return [];
      const near = detailed ? new THREE.InstancedMesh(treeGeometry(TREE_KINDS[kind], true), mats[1], Math.min(NEAR_MAX, list.length)) : null;
      const at = new Float32Array(list.length * 2), matrices = new Float32Array(list.length * 16), colors = new Float32Array(list.length * 3);
      const tiles = new Map<string, number[]>();
      list.forEach((i, k) => {
        const x = trees[i] / 10, z = trees[i + 1] / 10, r = trees[i + 3] / 10, h = trees[i + 4] / 10;
        const seed = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
        const other = (seed * 97.31) % 1;
        p.set(x, ground.height(x, z) + 0.05, z);
        q.setFromAxisAngle(up, seed * Math.PI * 2);
        s.set(other > 0.5 ? r : -r, h, r); // half of them mirrored, for variety
        m.compose(p, q, s).toArray(matrices, k * 16);
        // each tree its own green: some yellower, some bluer, some dusty
        c.setRGB(0.46 + seed * 0.24, 0.5 + other * 0.16, 0.42 + ((seed * 31.7) % 1) * 0.26).toArray(colors, k * 3);
        at[k * 2] = x;
        at[k * 2 + 1] = z;
        const tile = `${Math.floor(x / TILE_M)},${Math.floor(z / TILE_M)}`;
        const t = tiles.get(tile);
        if (t) t.push(k);
        else tiles.set(tile, [k]);
      });
      // one far mesh per tile of the district, so those behind the camera are not drawn at all
      const farGeo = treeGeometry(TREE_KINDS[kind], false);
      for (const t of tiles.values()) {
        const far = new THREE.InstancedMesh(farGeo, mats[0], t.length);
        far.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(t.length * 3), 3);
        t.forEach((k, n) => {
          far.instanceMatrix.array.set(matrices.subarray(k * 16, k * 16 + 16), n * 16);
          far.instanceColor?.array.set(colors.subarray(k * 3, k * 3 + 3), n * 3);
        });
        far.castShadow = detailed; // round the district nobody sees them, and they cost a second drawing
        far.receiveShadow = true;
        far.customDepthMaterial = depth;
        far.raycast = () => {};
        far.computeBoundingSphere();
        farMeshes.push(far);
        group.add(far);
      }
      if (near) {
        near.receiveShadow = true;
        near.raycast = () => {};
        near.frustumCulled = false;
        near.count = 0;
        near.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(near.instanceMatrix.count * 3), 3);
        group.add(near);
      }
      return [{ near, at, matrices, colors }];
    });
    const last = new THREE.Vector3(Infinity, 0, 0);
    const look = new THREE.Vector3();
    /** Refills the near meshes when the camera has moved on. */
    const update = (camera: THREE.Camera) => {
      if (reach !== Infinity) {
        const from = group.worldToLocal(camera.position.clone());
        for (const far of farMeshes) if (far.boundingSphere) far.visible = far.boundingSphere.distanceToPoint(from) < reach;
      }
      if (!detailed) return;
      // around a point a little ahead of the camera, in the model's own metres
      camera.getWorldDirection(look);
      const flat = Math.hypot(look.x, look.z) || 1;
      const eye = group.worldToLocal(camera.position.clone());
      const up = eye.y - ground.height(eye.x, eye.z);
      const ahead = Math.min(140, up + 40);
      const x = eye.x + (look.x / flat) * ahead, z = eye.z + (look.z / flat) * ahead;
      if (Math.hypot(x - last.x, z - last.z) < 25 && Math.abs(eye.y - last.y) < 25) return;
      last.set(x, eye.y, z);
      let r = up > NEAR_M * 1.4 ? 0 : NEAR_M;
      // so many trees near by that a kind would not fit: draw the leafy ones a little less far
      for (let tries = 0; tries < 6 && r > 0; tries++) {
        const over = kinds.some(({ at, near }) => {
          let n = 0;
          for (let i = 0; i < at.length; i += 2) if ((at[i] - x) ** 2 + (at[i + 1] - z) ** 2 < r * r) n++;
          return near !== null && n > near.instanceMatrix.count;
        });
        if (!over) break;
        r *= 0.75;
      }
      for (const { near, at, matrices, colors } of kinds) {
        if (!near) continue;
        let n = 0;
        for (let i = 0; i < at.length && n < near.instanceMatrix.count; i += 2) {
          if ((at[i] - x) ** 2 + (at[i + 1] - z) ** 2 >= r * r) continue;
          const k = i / 2;
          near.instanceMatrix.array.set(matrices.subarray(k * 16, k * 16 + 16), n * 16);
          if (near.instanceColor) near.instanceColor.array.set(colors.subarray(k * 3, k * 3 + 3), n * 3);
          n++;
        }
        near.count = n;
        near.visible = n > 0;
        near.instanceMatrix.needsUpdate = true;
        if (near.instanceColor) near.instanceColor.needsUpdate = true;
      }
      own.uNearAt.value.set(x, 0, z, r);
    };
    return { group, meshes: [...farMeshes, ...kinds.flatMap((k) => k.near ?? [])], mats, depth, update };
  }, [trees, ground, own, detailed, reach]);
  useEffect(
    () => () => {
      for (const mesh of set.meshes) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      set.mats.forEach((m) => m.dispose());
      set.depth.dispose();
    },
    [set],
  );

  useFrame(({ camera }) => set.update(camera));

  return <primitive object={set.group} />;
}

const HIDE_NEAR = `
  if ( uNearAt.w > 0.0 && distance( instanceMatrix[ 3 ].xz, uNearAt.xz ) < uNearAt.w ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );`;

function leafMaterial(own: Record<string, THREE.IUniform>, near: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: leafAtlas(), vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, alphaTest: 0.35, alphaToCoverage: true, envMapIntensity: 1.4 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own, { uTime: atmosphere.uTime, uSunDir: atmosphere.uSunDir, uSunCol: atmosphere.uSunCol, uNight: atmosphere.uNight });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nuniform float uTime;\nuniform vec4 uNearAt;")
      .replace(
        "#include <begin_vertex>",
        near
          ? `#include <begin_vertex>
          float gust = sin( uTime * 1.1 + instanceMatrix[ 3 ].x * 0.05 ) * 0.5 + 0.7;
          transformed.xz += vec2( sin( uTime * 1.9 + instanceMatrix[ 3 ].z + position.x * 3.0 ), cos( uTime * 1.6 + instanceMatrix[ 3 ].x + position.z * 3.0 ) ) * 0.012 * gust * position.y * position.y;`
          : "#include <begin_vertex>",
      )
      .replace("#include <project_vertex>", `#include <project_vertex>\nvWPos = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;${near ? "" : HIDE_NEAR}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nuniform vec3 uSunDir;\nuniform vec3 uSunCol;\nuniform float uNight;")
      .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.rgb *= vec3( ${OLIVE.join(", ")} );${near ? "\ndiffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.6, 0.1 ) ) ), 0.24 );" : ""}`)
      // both sides of a leaf card are lit as the outside of the crown
      .replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"))
      // sunlight shining through the leaves, strongest when looking towards the sun
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float through = pow( max( dot( normalize( vWPos - cameraPosition ), uSunDir ), 0.0 ), 3.0 );
        totalEmissiveRadiance += diffuseColor.rgb * uSunCol * ( 0.24 + 0.55 * through ) * ( 1.0 - uNight );
        // leaves pass the sky's light on among themselves: a crown is never black inside
        totalEmissiveRadiance += ( diffuseColor.rgb * 0.2 + dot( diffuseColor.rgb, vec3( 0.33 ) ) * vec3( 0.045, 0.05, 0.06 ) ) * ( 1.0 - uNight );
        totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.76, 0.5 ) * 0.7 * uNight; // street light from below`,
      );
  };
  m.customProgramCacheKey = () => (near ? "leaf-near" : "leaf-far");
  return m;
}

/** Shadows come from the far crowns, drawn a little smaller, so the leaves outside do not shade themselves. */
function depthMaterial(): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ map: leafAtlas(), alphaTest: 0.4, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.xz *= 0.88;\ntransformed.y *= 0.94;");
  };
  m.customProgramCacheKey = () => "leaf-depth";
  return m;
}
