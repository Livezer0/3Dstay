import "server-only";
import { parseIcal } from "@/lib/ical";
import type { IcalSyncSummary, Repo } from "@/lib/repo";
import type { Unit } from "@/lib/types";

const MAX_FEED_BYTES = 2_000_000;

export interface UnitSyncResult {
  unitId: string;
  ok: boolean;
  summary?: IcalSyncSummary;
  skipped?: number;
  error?: string;
  unit?: Unit;
}

/** Validates a host-supplied feed URL. Relative URLs (demo feed) are only allowed in mock mode. */
export function resolveFeedUrl(raw: string, origin: string, allowRelative: boolean): URL {
  if (raw.startsWith("/")) {
    if (!allowRelative) throw new Error("Feed URL must be an absolute https:// URL");
    return new URL(raw, origin);
  }
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("Feed URL must use https://");
  const host = url.hostname;
  // Basic SSRF guard: no IP literals or local hostnames.
  if (/^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Feed host is not allowed");
  }
  return url;
}

async function fetchFeed(url: URL): Promise<string> {
  const res = await fetch(url, {
    headers: { accept: "text/calendar, text/plain;q=0.9" },
    redirect: "follow",
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Feed responded ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_FEED_BYTES) throw new Error("Feed is too large");
  return text;
}

export async function syncUnit(repo: Repo, unit: Unit, origin: string): Promise<UnitSyncResult> {
  if (!unit.airbnb_ical_url) return { unitId: unit.id, ok: false, error: "No Airbnb iCal URL set" };
  try {
    const url = resolveFeedUrl(unit.airbnb_ical_url, origin, repo.mode === "mock");
    const { events, skipped } = parseIcal(await fetchFeed(url));
    const summary = await repo.replaceIcalBlocks(unit.id, events);
    const updated = await repo.setUnitSync(unit.id, "ok", null);
    return { unitId: unit.id, ok: true, summary, skipped: skipped.length, unit: updated };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Sync failed";
    const updated = await repo.setUnitSync(unit.id, "error", message).catch(() => undefined);
    return { unitId: unit.id, ok: false, error: message, unit: updated };
  }
}
