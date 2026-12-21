"use client";

import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, N8AO, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";

/**
 * Camera-like finish for the studio: ambient occlusion (contact shadows where walls meet the street and
 * between towers, which flat-lit models lack), a soft glow on lit windows, filmic tone mapping and a
 * light colour grade. The composer turns off the renderer's own tone mapping, so it is done here.
 */
export default function Effects({ windows, saturation, clean }: { windows: number; saturation: number; clean: boolean }) {
  return (
    <EffectComposer multisampling={0}>
      <N8AO aoRadius={clean ? 18 : 24} distanceFalloff={0.6} intensity={clean ? 2.2 : 3} aoSamples={12} denoiseSamples={4} halfRes quality="medium" />
      <Bloom intensity={0.25 + windows * 0.6} luminanceThreshold={windows > 0.3 ? 0.55 : 0.92} luminanceSmoothing={0.2} mipmapBlur />
      <HueSaturation saturation={clean ? 0 : saturation} />
      <BrightnessContrast contrast={clean ? 0.04 : 0.1} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <Vignette offset={0.32} darkness={clean ? 0.3 : 0.38} />
      <SMAA />
    </EffectComposer>
  );
}
