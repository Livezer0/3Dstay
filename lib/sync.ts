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

/** Airbnb's own sites: airbnb.com, www.airbnb.com.ph, fr.airbnb.ca, www.airbnb.co.uk, ... */
const AIRBNB_HOST = /^(?:www\.|[a-z]{2}(?:-[a-z]{2})?\.)?airbnb\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/;

/**
 * Validates a host-supplied feed URL. Only Airbnb's sites: the server fetches this address, so anything else could
 * point it at itself or at private machines. Relative URLs (demo feed) are only allowed in mock mode.
 */
export function resolveFeedUrl(raw: string, origin: string, allowRelative: boolean): URL {
  if (allowRelative && raw.startsWith("/api/ical/demo-airbnb/")) return new URL(raw, origin);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Paste the full address of the Airbnb calendar, starting with https://");
  }
  if (url.protocol !== "https:") throw new Error("Feed URL must use https://");
  if (!AIRBNB_HOST.test(url.hostname) || url.port || url.username || url.password) {
    throw new Error("Only calendar links from Airbnb are accepted (https://www.airbnb.com/calendar/ical/…)");
  }
  return url;
}

const MAX_REDIRECTS = 3;

async function fetchFeed(raw: string, origin: string, allowRelative: boolean): Promise<string> {
  const signal = AbortSignal.timeout(10_000);
  let url = resolveFeedUrl(raw, origin, allowRelative);
  for (let hop = 0; ; hop++) {
    // each step of a redirect must pass the same check, so follow them by hand
    const res = await fetch(url, { headers: { accept: "text/calendar, text/plain;q=0.9" }, redirect: "manual", signal, cache: "no-store" });
    if (res.status >= 300 && res.status < 400) {
      const to = res.headers.get("location");
      if (!to || hop >= MAX_REDIRECTS) throw new Error("The calendar link redirects too often");
      url = resolveFeedUrl(new URL(to, url).href, origin, false);
      continue;
    }
    if (!res.ok) throw new Error(`Feed responded ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_FEED_BYTES) throw new Error("Feed is too large");
    return text;
  }
}

export async function syncUnit(repo: Repo, unit: Unit, origin: string): Promise<UnitSyncResult> {
  if (!unit.airbnb_ical_url) return { unitId: unit.id, ok: false, error: "No Airbnb iCal URL set" };
  try {
    const { events, skipped, problems } = parseIcal(await fetchFeed(unit.airbnb_ical_url, origin, repo.mode === "mock"));
    // With unreadable events we can't tell what is gone from Airbnb: block what is new, remove nothing.
    const summary = await repo.replaceIcalBlocks(unit.id, events, problems.length === 0);
    if (problems.length > 0) {
      const reasons = [...new Set(problems.map((p) => p.reason))].join(", ");
      const error = `${problems.length} event${problems.length === 1 ? "" : "s"} in the Airbnb calendar could not be read (${reasons}). Check these dates on Airbnb. No blocked dates were removed`;
      return { unitId: unit.id, ok: false, summary, error, unit: await repo.setUnitSync(unit.id, "error", error) };
    }
    const updated = await repo.setUnitSync(unit.id, "ok", null);
    return { unitId: unit.id, ok: true, summary, skipped: skipped.length, unit: updated };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Sync failed";
    const updated = await repo.setUnitSync(unit.id, "error", message).catch(() => undefined);
    return { unitId: unit.id, ok: false, error: message, unit: updated };
  }
}
