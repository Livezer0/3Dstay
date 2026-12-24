"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, N8AO, ToneMapping, Vignette } from "@react-three/postprocessing";
import { type BloomEffect, type HueSaturationEffect, ToneMappingMode } from "postprocessing";
import type { Ground } from "./ground";
import { HeightColours } from "./heightColours";

/**
 * N8AO notices transparent materials (clouds, stars, sea) and then renders the whole scene twice more
 * every frame to keep AO off them. The city's AO is on opaque buildings and streets, so skip that.
 */
interface AoPass {
  configuration: { transparencyAware: boolean; aoRadius: number; intensity: number };
}

function opaqueOnly(pass: AoPass | null) {
  if (pass?.configuration) pass.configuration.transparencyAware = false;
}

/** Contact shadows as wide as the view asks for: whole street canyons from the air, doorways and kerbs down in the street. */
function AoScale({ pass }: { pass: RefObject<AoPass | null> }) {
  useFrame(({ camera }) => reach(pass.current, THREE.MathUtils.smoothstep(camera.position.y, 15, 220)));
  return null;
}

function reach(pass: AoPass | null, high: number) {
  if (!pass?.configuration) return;
  pass.configuration.aoRadius = THREE.MathUtils.lerp(5, 24, high);
  pass.configuration.intensity = THREE.MathUtils.lerp(2, 3, high);
}

/** What the height colours need to know about the scene. */
export interface HeightsOn {
  ground: Ground;
  center: { lat: number; lng: number };
  datum: number;
}

/** Colours the ground by its height above the sea (see heightColours.ts). */
function Heights({ ground, center, datum }: HeightsOn) {
  const camera = useThree((st) => st.camera);
  const effect = useMemo(() => new HeightColours(camera, ground, center, datum), [camera, ground, center, datum]);
  useEffect(() => () => effect.dispose(), [effect]);
  return <primitive object={effect} dispose={null} />;
}

/**
 * Camera-like finish for the studio: ambient occlusion (contact shadows where walls meet the street and
 * between towers, which flat-lit models lack), a soft glow on lit windows, filmic tone mapping and a
 * light colour grade. The composer turns off the renderer's own tone mapping, so it is done here, and
 * it anti-aliases with 4x MSAA, as crisp as the canvas's own anti-aliasing (2x after the browser has
 * dropped the 3D view for lack of graphics memory).
 *
 * Speed: @react-three/postprocessing builds a new effect (and recompiles its shaders) whenever an
 * effect's props change, so the values that follow the time slider are set on the live effects, and
 * the props stay fixed. Bloom only runs while windows are lit; the AO uses its fastest preset at half
 * resolution and ignores transparency.
 */
export default function Effects({ windows, saturation, lowGpu = false, heights = null }: { windows: number; saturation: number; lowGpu?: boolean; heights?: HeightsOn | null }) {
  const bloom = useRef<BloomEffect>(null);
  const grade = useRef<HueSaturationEffect>(null);
  const ao = useRef<AoPass | null>(null);
  const takeAo = useCallback((pass: unknown) => {
    ao.current = pass as AoPass | null;
    opaqueOnly(ao.current);
  }, []);
  const glow = windows > 0.05;

  useEffect(() => {
    if (bloom.current) bloom.current.intensity = 0.3 + windows * 0.7;
  }, [windows, glow]);

  useEffect(() => {
    if (grade.current) grade.current.saturation = saturation;
  }, [saturation]);

  return (
    <>
      <AoScale pass={ao} />
      <EffectComposer multisampling={lowGpu ? 2 : 4}>
        <N8AO ref={takeAo} aoRadius={24} distanceFalloff={0.6} intensity={3} halfRes quality="performance" />
        {glow ? <Bloom ref={bloom} intensity={0.5} luminanceThreshold={0.55} luminanceSmoothing={0.2} mipmapBlur /> : <></>}
        <HueSaturation ref={grade} saturation={0} />
        <BrightnessContrast contrast={0.17} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        {heights ? <Heights {...heights} /> : <></>}
        <Vignette offset={0.32} darkness={0.38} />
      </EffectComposer>
    </>
  );
}
