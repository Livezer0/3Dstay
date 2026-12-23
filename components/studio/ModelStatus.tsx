"use client";

import { useEffect, useState, type Ref } from "react";
import { useModelProgress } from "./modelProgress";

/** No news for this long (seconds) while a model downloads: offer to start again. */
const STALLED_S = 20;

/** Says what the detailed 3D model of the open area is doing until it is there, and lets a stuck one start again. */
export default function ModelStatus({ url, area, onRetry, pill }: { url: string; area: string; onRetry: () => void; pill: Ref<HTMLSpanElement> }) {
  const { bytes, done, failed } = useModelProgress(url);
  const news = `${url} ${bytes} ${done} ${failed}`;
  const [stalled, setStalled] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setStalled(news), (done ? 3 : 1) * STALLED_S * 1000);
    return () => clearTimeout(t);
  }, [news, done]);
  const slow = stalled === news;
  const text = failed
    ? `${area} did not load`
    : done
      ? `Placing the buildings of ${area}…`
      : slow
        ? `${area} is slow to load`
        : `Loading detailed ${area}…${bytes > 50_000 ? ` ${(bytes / 1e6).toFixed(1)} MB` : ""}`;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[13rem] z-10 flex justify-center px-3 md:right-[var(--panel,400px)]" role="status">
      <span ref={pill} className="pointer-events-auto flex items-center gap-3 rounded-full bg-neutral-900/90 px-4 py-2 text-sm text-white shadow-xl ring-1 ring-white/15 backdrop-blur">
        {!failed && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/25 border-t-orange-400" />}
        {text}
        {(failed || slow) && (
          <button type="button" onClick={onRetry} className="shrink-0 rounded-full bg-orange-500 px-3 py-0.5 font-medium hover:bg-orange-400">
            Try again
          </button>
        )}
      </span>
    </div>
  );
}
