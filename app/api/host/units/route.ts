import { handleError, int, jsonError, readJson, str } from "@/lib/api";
import { requireHost } from "@/lib/host";
import { getRepo } from "@/lib/repo";
import { resolveFeedUrl } from "@/lib/sync";


/** The signed-in host's units with all their blocks (any source). */
export async function GET() {
  try {
    const repo = getRepo();
    const hostId = await requireHost(repo);
    const [towers, units] = await Promise.all([repo.listTowers(), repo.listUnitsByHost(hostId)]);
    const blocks = units.length ? await repo.listBlocks(units.map((u) => u.id)) : [];
    return Response.json({ mode: repo.mode, towers, units, blocks });
  } catch (err) {
    return handleError(err);
  }
}

/** Create a unit. Coordinates come from the selected tower (never from the client). */
export async function POST(request: Request) {
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body", 400);
  try {
    const repo = getRepo();
    const hostId = await requireHost(repo);
    const towerId = str(body.towerId, 100);
    const tower = towerId ? await repo.getTower(towerId) : null;
    const title = str(body.title, 120);
    const floorNumber = int(body.floorNumber, 1, tower?.total_floors ?? 200);
    const nightlyRatePhp = int(body.nightlyRatePhp, 500, 200_000);
    const cleaningFeePhp = int(body.cleaningFeePhp, 0, 20_000);
    const maxGuests = int(body.maxGuests, 1, 20);
    const bedrooms = int(body.bedrooms, 0, 10);
    const viewOrientation = str(body.viewOrientation, 80);
    const icalRaw = typeof body.airbnbIcalUrl === "string" ? body.airbnbIcalUrl.trim() : "";
    const amenities = Array.isArray(body.amenities)
      ? body.amenities.filter((a): a is string => typeof a === "string" && a.length <= 40).slice(0, 30)
      : [];

    const fields: Record<string, string> = {};
    if (!tower) fields.towerId = "Pick a tower";
    if (!title) fields.title = "Add a listing title";
    if (!floorNumber) fields.floorNumber = tower ? `Floor must be 1–${tower.total_floors}` : "Enter a floor";
    if (!nightlyRatePhp) fields.nightlyRatePhp = "Nightly rate must be ₱500–₱200,000";
    if (cleaningFeePhp === null) fields.cleaningFeePhp = "Cleaning fee must be ₱0–₱20,000";
    if (!maxGuests) fields.maxGuests = "Guests must be 1–20";
    if (bedrooms === null) fields.bedrooms = "Bedrooms must be 0–10";
    if (!viewOrientation) fields.viewOrientation = "Pick a view orientation";
    if (icalRaw) {
      try {
        resolveFeedUrl(icalRaw, "http://localhost", repo.mode === "mock");
      } catch (e) {
        fields.airbnbIcalUrl = e instanceof Error ? e.message : "Invalid URL";
      }
    }
    if (Object.keys(fields).length > 0 || !tower || !title || !floorNumber || !nightlyRatePhp || cleaningFeePhp === null || !maxGuests || bedrooms === null || !viewOrientation) {
      return jsonError("Please fix the highlighted fields", 422, { fields });
    }

    const unit = await repo.createUnit({
      towerId: tower.id, hostId, title, floorNumber, viewOrientation, bedrooms,
      nightlyRatePhp, cleaningFeePhp, maxGuests, amenities, airbnbIcalUrl: icalRaw || null,
    });
    return Response.json({ unit }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
