import "server-only";
import { isSupabaseConfigured, serviceRoleKey } from "@/lib/env";
import { getRepo } from "@/lib/repo";
import { syncUnit } from "@/lib/sync";

const EVERY_MS = 30 * 60 * 1000;
const FIRST_MS = 20 * 1000;

/** Airbnb sync of every unit, then the payouts that are due. */
async function runJobs(): Promise<void> {
  const repo = getRepo();
  const origin = `http://localhost:${process.env.PORT || 3000}`; // only the demo feeds live on this site
  let failed = 0;
  const units = await repo.listUnitsToSync();
  for (const unit of units) if (!(await syncUnit(repo, unit, origin)).ok) failed++;
  const released = await repo.releaseDuePayouts(new Date());
  console.log(`[schedule] synced ${units.length - failed} of ${units.length} Airbnb calendars, released ${released.length} payouts`);
}

/**
 * Runs the jobs every 30 minutes for as long as this server runs. On hosting that sleeps between visits
 * (serverless), let an outside scheduler call GET /api/ical/sync and GET /api/payouts/release with CRON_SECRET.
 */
export function startSchedule(): void {
  const g = globalThis as typeof globalThis & { __manila3dSchedule?: boolean };
  if (g.__manila3dSchedule) return;
  g.__manila3dSchedule = true;
  if (isSupabaseConfigured() && !serviceRoleKey()) {
    console.warn("[schedule] Airbnb calendars are NOT synced by themselves: set SUPABASE_SERVICE_ROLE_KEY in .env.local and restart");
    return;
  }
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await runJobs();
    } catch (err) {
      console.error("[schedule] failed:", err instanceof Error ? err.message : err);
    } finally {
      busy = false;
    }
  };
  setTimeout(tick, FIRST_MS).unref();
  setInterval(tick, EVERY_MS).unref();
}
