import { handleError, isAuthorizedCron, jsonError, readJson, str } from "@/lib/api";
import { requireOwnedUnit } from "@/lib/host";
import { getRepo } from "@/lib/repo";
import { syncUnit } from "@/lib/sync";

/** POST { unitId } — host-triggered sync of one unit's Airbnb feed. */
export async function POST(request: Request) {
  const body = await readJson(request);
  const unitId = str(body?.unitId, 100);
  if (!unitId) return jsonError("unitId is required", 400);
  try {
    const repo = getRepo();
    const unit = await requireOwnedUnit(repo, unitId);
    const result = await syncUnit(repo, unit, new URL(request.url).origin);
    return Response.json(result, { status: result.ok ? 200 : 502 });
  } catch (err) {
    return handleError(err);
  }
}

/** GET — cron: sync every unit that has an Airbnb feed (optionally ?unitId= for one). */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return jsonError("Unauthorized", 401);
  const url = new URL(request.url);
  const only = url.searchParams.get("unitId");
  try {
    const repo = getRepo();
    const units = (await repo.listUnits()).filter((u) => u.listing_type === "stay" && u.airbnb_ical_url && (!only || u.id === only));
    const results = [];
    for (const unit of units) results.push(await syncUnit(repo, unit, url.origin));
    return Response.json({
      synced: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results: results.map((r) => ({ unitId: r.unitId, ok: r.ok, summary: r.summary, skipped: r.skipped, error: r.error })),
    });
  } catch (err) {
    return handleError(err);
  }
}
