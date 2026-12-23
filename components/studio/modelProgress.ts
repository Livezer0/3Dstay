import { useSyncExternalStore } from "react";
import type * as THREE from "three";

/** How far the download of a district model is, by address, for the message over the picture. */
export interface Progress {
  bytes: number;
  done: boolean;
  failed: boolean;
}

const START: Progress = { bytes: 0, done: false, failed: false };
const state = new Map<string, Progress>();
const listeners = new Set<() => void>();

function set(url: string, p: Partial<Progress>) {
  state.set(url, { ...(state.get(url) ?? START), ...p });
  listeners.forEach((f) => f());
}

const watched = new WeakSet<object>();

/** Makes a loader (shared by all models) report its downloads here. */
export function reportProgress(loader: THREE.Loader) {
  if (watched.has(loader)) return;
  watched.add(loader);
  const load = loader.load.bind(loader);
  loader.load = (url, onLoad, onProgress, onError) => {
    set(url, START);
    return load(
      url,
      (data) => {
        set(url, { done: true });
        onLoad?.(data);
      },
      (e) => {
        set(url, { bytes: e.loaded });
        onProgress?.(e);
      },
      (error) => {
        set(url, { failed: true });
        onError?.(error);
      },
    );
  };
}

export function useModelProgress(url: string | null): Progress {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => (url && state.get(url)) || START,
    () => START,
  );
}
