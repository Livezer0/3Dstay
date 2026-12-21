import type { LightPreset } from "@/components/map/camera";

/**
 * Continuous time of day for the 3D Studio: the sun's path over Manila (rises in the east, passes high
 * in the south, sets over the bay in the west), its colour, the sky and haze, and how many windows are lit.
 * Hours are local time, 0–24; sunrise is about 6:00 and sunset about 18:00 all year round in Manila.
 */
export interface DayLight {
  /** Sun (or, at night, moon) position, in metres from the scene origin: +x east, +y up, +z south. */
  sun: [number, number, number];
  sunColor: string;
  sunI: number;
  hemi: number;
  /** Fog / haze colour, also the background when the sky is hidden. */
  fog: string;
  /** Exponential haze density (Detailed look). */
  haze: number;
  /** Lit-window strength (0 in daylight). */
  windows: number;
  /** Draw the physical sky (sun above about -4°); otherwise a night sky with stars. */
  sky: boolean;
  turbidity: number;
  rayleigh: number;
  /** Stars' opacity, 0–1. */
  stars: number;
  /** Colour grade: a little more saturation in warm light. */
  saturation: number;
  /** Multiplier for photo-textured buildings (Google 3D), whose daylight is baked into the photos. */
  tint: string;
}

interface Key {
  h: number;
  sunColor: string;
  sunI: number;
  hemi: number;
  fog: string;
  haze: number;
  windows: number;
  turbidity: number;
  rayleigh: number;
  saturation: number;
  tint: string;
}

// Keyframes, looped over 24 h. Colours and strengths read from day, golden-hour and night photos of the CBD.
const KEYS: Key[] = [
  { h: 0, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.18, fog: "#0b1020", haze: 0.00006, windows: 0.8, turbidity: 2, rayleigh: 0.5, saturation: 0.05, tint: "#283150" },
  { h: 5.2, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.2, fog: "#141a2c", haze: 0.00006, windows: 0.7, turbidity: 2, rayleigh: 0.5, saturation: 0.05, tint: "#2e3858" },
  { h: 6.0, sunColor: "#ffb27a", sunI: 1.8, hemi: 0.32, fog: "#dcb8a2", haze: 0.00006, windows: 0.35, turbidity: 8, rayleigh: 2.6, saturation: 0.1, tint: "#e9bfa6" },
  { h: 7.5, sunColor: "#ffe3c4", sunI: 3.6, hemi: 0.36, fog: "#c5d3e2", haze: 0.000048, windows: 0, turbidity: 4, rayleigh: 2, saturation: 0.06, tint: "#fff3e4" },
  { h: 12, sunColor: "#fffaf0", sunI: 3.8, hemi: 0.4, fog: "#b8cde4", haze: 0.000042, windows: 0, turbidity: 3, rayleigh: 1.8, saturation: 0.08, tint: "#ffffff" },
  { h: 15.8, sunColor: "#fff0dc", sunI: 3.9, hemi: 0.36, fog: "#c3d1e0", haze: 0.000045, windows: 0, turbidity: 4, rayleigh: 2, saturation: 0.08, tint: "#fff6ea" },
  { h: 17.0, sunColor: "#ffc684", sunI: 4.0, hemi: 0.3, fog: "#e4c6a6", haze: 0.00005, windows: 0.1, turbidity: 8, rayleigh: 2.4, saturation: 0.12, tint: "#ffd8ad" },
  { h: 17.8, sunColor: "#ff9a55", sunI: 2.6, hemi: 0.32, fog: "#dba78a", haze: 0.000055, windows: 0.35, turbidity: 10, rayleigh: 3, saturation: 0.12, tint: "#e7a483" },
  { h: 18.5, sunColor: "#8fa7ff", sunI: 0.55, hemi: 0.32, fog: "#46557a", haze: 0.000058, windows: 0.65, turbidity: 4, rayleigh: 1.2, saturation: 0.08, tint: "#5d6b94" },
  { h: 19.4, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.18, fog: "#0b1020", haze: 0.00006, windows: 0.8, turbidity: 2, rayleigh: 0.5, saturation: 0.05, tint: "#283150" },
  { h: 24, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.18, fog: "#0b1020", haze: 0.00006, windows: 0.8, turbidity: 2, rayleigh: 0.5, saturation: 0.05, tint: "#283150" },
];

const SUNRISE = 6;
const SUNSET = 18;
const R = 2000;
const MOON: [number, number, number] = [500, 900, -700];

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const x = hex(a);
  const y = hex(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Sun elevation in degrees: 0 at sunrise and sunset, 62° at noon (the sun of the cooler months, whose
 * longer shadows show the city best). */
export function sunElevation(hour: number): number {
  return 62 * Math.sin((Math.PI * (hour - SUNRISE)) / (SUNSET - SUNRISE));
}

export function lightAt(hour: number): DayLight {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const t = Math.min(1, Math.max(0, (h - a.h) / (b.h - a.h)));
  const elev = sunElevation(h);
  let sun: [number, number, number];
  if (elev > -6) {
    // From east (+x) through the south (+z, Manila is north of the tropic most of the year) to the west.
    const theta = (Math.PI * (h - SUNRISE)) / (SUNSET - SUNRISE);
    const e = (Math.max(elev, 1.5) * Math.PI) / 180;
    sun = [Math.cos(theta) * Math.cos(e) * R, Math.sin(e) * R, Math.sin(theta) * 0.45 * Math.cos(e) * R];
  } else {
    sun = MOON;
  }
  return {
    sun,
    sunColor: mixHex(a.sunColor, b.sunColor, t),
    sunI: lerp(a.sunI, b.sunI, t),
    hemi: lerp(a.hemi, b.hemi, t),
    fog: mixHex(a.fog, b.fog, t),
    haze: lerp(a.haze, b.haze, t),
    windows: lerp(a.windows, b.windows, t),
    sky: elev > -4,
    turbidity: lerp(a.turbidity, b.turbidity, t),
    rayleigh: lerp(a.rayleigh, b.rayleigh, t),
    stars: Math.min(1, Math.max(0, (-elev - 2) / 8)),
    saturation: lerp(a.saturation, b.saturation, t),
    tint: mixHex(a.tint, b.tint, t),
  };
}

/** The nearest of the three fixed looks, for things that only come in day, dusk and night. */
export function presetAt(hour: number): LightPreset {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 6.4 && h < 16.9) return "day";
  if ((h >= 16.9 && h < 18.6) || (h >= 5.6 && h < 6.4)) return "dusk";
  return "night";
}

/** "17:03" */
export function clockLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const m = Math.floor((h % 1) * 60);
  return `${String(Math.floor(h)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** What photographers call this light. */
export function lightName(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5.3 && h < 6.4) return "Sunrise";
  if (h >= 6.4 && h < 10) return "Morning";
  if (h >= 10 && h < 14) return "Midday";
  if (h >= 14 && h < 16.6) return "Afternoon";
  if (h >= 16.6 && h < 17.7) return "Golden hour";
  if (h >= 17.7 && h < 18.3) return "Sunset";
  if (h >= 18.3 && h < 19.2) return "Blue hour";
  return "Night";
}
