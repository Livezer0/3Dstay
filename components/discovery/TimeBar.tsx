"use client";

import { useEffect, useRef } from "react";
import { clockLabel, lightName } from "@/components/studio/timeOfDay";

/** Hours of the day the slider covers, from before sunrise to well after dark. */
const MIN_H = 5;
const MAX_H = 21;
/** Playback speed: hours of daylight per second. */
const PLAY_H_PER_S = 0.35;

/**
 * Time of day for the 3D Studio: play button, the time and the name of the light ("Golden hour"),
 * and a slider from sunrise to night.
 */
export function TimeBar({ hour, onHour, playing, onPlaying, className = "" }: { hour: number; onHour: (h: number) => void; playing: boolean; onPlaying: (p: boolean) => void; className?: string }) {
  const hourRef = useRef(hour);
  useEffect(() => {
    // follow the slider when it is dragged; during playback the ref runs ahead of the minute shown
    if (Math.abs(hourRef.current - hour) > 1 / 60) hourRef.current = hour;
  }, [hour]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let sent = Math.floor(hourRef.current * 60);
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      let h = hourRef.current + dt * PLAY_H_PER_S;
      if (h > MAX_H) h = MIN_H;
      hourRef.current = h;
      // re-render the studio once per clock minute (about 20 times a second), not on every frame
      const minute = Math.floor(h * 60);
      if (minute !== sent) {
        sent = minute;
        onHour(minute / 60);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, onHour]);

  const pct = ((hour - MIN_H) / (MAX_H - MIN_H)) * 100;
  return (
    <div data-keep-clear className={`flex items-center gap-3 rounded-full bg-neutral-900/80 py-1.5 pr-4 pl-1.5 shadow-lg ring-1 ring-white/10 backdrop-blur-xl ${className}`}>
      <button
        type="button"
        onClick={() => onPlaying(!playing)}
        aria-label={playing ? "Pause the time of day" : "Play the time of day"}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-orange-500 text-white hover:bg-orange-400"
      >
        {playing ? (
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-current" aria-hidden>
            <rect x="3" y="2" width="3.5" height="12" rx="1" />
            <rect x="9.5" y="2" width="3.5" height="12" rx="1" />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden>
            <path d="M4 2.5v11a.8.8 0 0 0 1.2.7l9-5.5a.8.8 0 0 0 0-1.4l-9-5.5A.8.8 0 0 0 4 2.5z" />
          </svg>
        )}
      </button>
      <div className="w-[5.5rem] shrink-0 leading-tight">
        <div className="text-base font-semibold text-white tabular-nums">{clockLabel(hour)}</div>
        <div className="text-[11px] text-neutral-400">{lightName(hour)}</div>
      </div>
      <span aria-hidden className="text-sm">☀️</span>
      <div className="relative h-6 min-w-24 flex-1">
        <div
          className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full"
          style={{ background: "linear-gradient(90deg,#f6b26b 0%,#f7d9a0 12%,#cfe3f5 30%,#cfe3f5 62%,#f5a35b 76%,#e06a3a 82%,#41507e 88%,#151b2e 100%)" }}
        />
        <div className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow ring-2 ring-orange-500" style={{ left: `${pct}%` }} />
        <input
          type="range"
          min={MIN_H}
          max={MAX_H}
          step={1 / 60}
          value={hour}
          onChange={(e) => {
            onPlaying(false);
            onHour(Number(e.target.value));
          }}
          aria-label="Time of day"
          aria-valuetext={`${clockLabel(hour)}, ${lightName(hour)}`}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </div>
      <span aria-hidden className="text-sm">🌙</span>
    </div>
  );
}
