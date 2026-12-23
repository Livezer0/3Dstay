import "server-only";
import { isSupabaseConfigured, serviceRoleKey } from "@/lib/env";
import { settleOpen } from "@/lib/payments";
import { getRepo } from "@/lib/repo";
import { payments } from "@/lib/repo/payments";
import { syncUnit } from "@/lib/sync";

const EVERY_MS = 30 * 60 * 1000;
const FIRST_MS = 20 * 1000;
const PAYMENTS_EVERY_MS = 60 * 1000;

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

/** Finds payments nobody told us about, sends late ones back and closes payment pages of bookings that ran out. */
async function checkPayments(): Promise<void> {
  const pay = payments();
  if (!pay) return;
  const { checked, failed, error } = await settleOpen(pay.store, pay.gateway);
  if (failed > 0) console.error(`[schedule] ${failed} of ${checked} payment pages could not be checked: ${error}`);
}

/**
 * Runs the jobs every 30 minutes for as long as this server runs. On hosting that sleeps between visits
 * (serverless), let an outside scheduler call GET /api/ical/sync, /api/payouts/release and /api/payments/settle with CRON_SECRET.
 */
export function startSchedule(): void {
  const g = globalThis as typeof globalThis & { __manila3dSchedule?: boolean };
  if (g.__manila3dSchedule) return;
  g.__manila3dSchedule = true;
  if (isSupabaseConfigured() && !serviceRoleKey()) {
    console.warn("[schedule] Airbnb calendars are NOT synced by themselves: set SUPABASE_SERVICE_ROLE_KEY in .env.local and restart");
    return;
  }
  const once = (work: () => Promise<void>) => {
    let busy = false;
    return async () => {
      if (busy) return;
      busy = true;
      try {
        await work();
      } catch (err) {
        console.error("[schedule] failed:", err instanceof Error ? err.message : err);
      } finally {
        busy = false;
      }
    };
  };
  const jobs = once(runJobs);
  setTimeout(jobs, FIRST_MS).unref();
  setInterval(jobs, EVERY_MS).unref();
  setInterval(once(checkPayments), PAYMENTS_EVERY_MS).unref();
}
