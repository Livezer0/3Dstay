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
  /** Colour of the light from the open sky. */
  hemiColor: string;
  /** Fog / haze colour, also the background when the sky is hidden. */
  fog: string;
  /** Exponential haze density. */
  haze: number;
  /** Lit-window strength (0 in daylight). */
  windows: number;
  /** How much of the sun's (or moon's) own disc shows, 0–1: none once it has set, while its glow remains. */
  disc: number;
  /** Daylight (sun above about -4°). */
  sky: boolean;
  /** Sky overhead and its brightness, the glow round the sun, and the clouds. */
  zenith: string;
  skyI: number;
  glow: string;
  cloudLit: string;
  cloudShade: string;
  /** How much of the sky the clouds cover, 0–1. */
  cloudCover: number;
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
  zenith: string;
  glow: string;
  cloudLit: string;
  cloudShade: string;
  saturation: number;
  tint: string;
}

// Keyframes, looped over 24 h. Colours and strengths read from day, golden-hour and night photos of the CBD.
const KEYS: Key[] = [
  { h: 0, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.5, fog: "#2a3050", haze: 0.000105, windows: 0.8, zenith: "#0c1838", glow: "#1a2340", cloudLit: "#2c3650", cloudShade: "#141c30", saturation: 0.05, tint: "#283150" },
  { h: 5.2, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.42, fog: "#232d4a", haze: 0.000105, windows: 0.7, zenith: "#0a1230", glow: "#2a3050", cloudLit: "#2a3148", cloudShade: "#10172a", saturation: 0.05, tint: "#2e3858" },
  { h: 6.0, sunColor: "#ffb27a", sunI: 1.66, hemi: 0.74, fog: "#dcb8a2", haze: 0.000105, windows: 0.35, zenith: "#4a6394", glow: "#ff9a58", cloudLit: "#ffc9a4", cloudShade: "#8d7f8d", saturation: 0.1, tint: "#e9bfa6" },
  { h: 7.5, sunColor: "#ffe3c4", sunI: 3.31, hemi: 0.61, fog: "#c5d3e2", haze: 0.000084, windows: 0, zenith: "#3f7cc0", glow: "#ffe2b8", cloudLit: "#fff4e6", cloudShade: "#9fabbc", saturation: 0.06, tint: "#fff3e4" },
  { h: 12, sunColor: "#fffaf0", sunI: 3.50, hemi: 0.68, fog: "#b8cde4", haze: 0.000073, windows: 0, zenith: "#2f6fbd", glow: "#fff6e4", cloudLit: "#ffffff", cloudShade: "#a9b6c6", saturation: 0.08, tint: "#ffffff" },
  { h: 15.8, sunColor: "#fff0dc", sunI: 3.59, hemi: 0.61, fog: "#c3d1e0", haze: 0.000079, windows: 0, zenith: "#3672b8", glow: "#ffedcf", cloudLit: "#fffaf0", cloudShade: "#a6b0be", saturation: 0.08, tint: "#fff6ea" },
  { h: 17.0, sunColor: "#ffc684", sunI: 3.68, hemi: 0.66, fog: "#e4c6a6", haze: 0.000087, windows: 0.1, zenith: "#4470a8", glow: "#ffc27a", cloudLit: "#ffe6c4", cloudShade: "#a89c9c", saturation: 0.12, tint: "#ffd8ad" },
  { h: 17.8, sunColor: "#ff9a55", sunI: 2.39, hemi: 0.78, fog: "#dba78a", haze: 0.000096, windows: 0.35, zenith: "#46598c", glow: "#ff8240", cloudLit: "#ffb488", cloudShade: "#7d6c7c", saturation: 0.12, tint: "#e7a483" },
  // the blue hour, read from a photo over Ayala Avenue: a clear blue sky, a mauve band low down, the last pink on west walls
  { h: 18.25, sunColor: "#ff9f86", sunI: 1.7, hemi: 1.3, fog: "#9aa0bd", haze: 0.0001, windows: 0.5, zenith: "#3c7cba", glow: "#f0907a", cloudLit: "#c3a9c0", cloudShade: "#6d7aa0", saturation: 0.04, tint: "#a9a6c4" },
  { h: 18.65, sunColor: "#a9a0d8", sunI: 0.5, hemi: 0.95, fog: "#5d6890", haze: 0.0001, windows: 0.65, zenith: "#28589a", glow: "#a06a86", cloudLit: "#6c729c", cloudShade: "#3a4670", saturation: 0.04, tint: "#5d6b94" },
  { h: 19.4, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.62, fog: "#333a5c", haze: 0.000105, windows: 0.8, zenith: "#0d1a3e", glow: "#1a2340", cloudLit: "#2c3650", cloudShade: "#141c30", saturation: 0.05, tint: "#283150" },
  { h: 24, sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.5, fog: "#2a3050", haze: 0.000105, windows: 0.8, zenith: "#0c1838", glow: "#1a2340", cloudLit: "#2c3650", cloudShade: "#141c30", saturation: 0.05, tint: "#283150" },
];

const SUNRISE = 6;
const SUNSET = 18;
const R = 2000;
/** The sky over the bay still lights west walls until the sun is this far down (degrees); then the moon takes over. */
const AFTERGLOW = -10;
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
  if (elev > AFTERGLOW) {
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
    // after sunset the sky's light on the walls is greyer than the sky itself
    hemiColor: mixHex("#c4d6ff", "#d9d6e4", Math.min(1, Math.max(0, 1 - Math.abs(elev + 5) / 9))),
    fog: mixHex(a.fog, b.fog, t),
    haze: lerp(a.haze, b.haze, t),
    windows: lerp(a.windows, b.windows, t),
    disc: elev > AFTERGLOW ? Math.min(1, Math.max(0, elev + 1.5)) : 1,
    sky: elev > -4,
    zenith: mixHex(a.zenith, b.zenith, t),
    skyI: 1,
    glow: mixHex(a.glow, b.glow, t),
    cloudLit: mixHex(a.cloudLit, b.cloudLit, t),
    cloudShade: mixHex(a.cloudShade, b.cloudShade, t),
    cloudCover: 0.5,
    stars: Math.min(1, Math.max(0, (-elev - 9) / 8)),
    saturation: lerp(a.saturation, b.saturation, t),
    tint: mixHex(a.tint, b.tint, t),
  };
}

/** The nearest of the three fixed looks, for things that only come in day, dusk and night. */
export function presetAt(hour: number): LightPreset {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 6.4 && h < 16.9) return "day";
  if ((h >= 16.9 && h < 18.8) || (h >= 5.6 && h < 6.4)) return "dusk";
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
