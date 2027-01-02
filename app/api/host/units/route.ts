import { handleError, int, jsonError, readJson, str } from "@/lib/api";
import { findBuilding } from "@/lib/building-index";
import { floorsOf, towerIdFor } from "@/lib/buildings";
import { requireHost, requireOwnedUnit } from "@/lib/host";
import { getRepo } from "@/lib/repo";
import type { ListingType } from "@/lib/types";
import { resolveFeedUrl, syncUnit } from "@/lib/sync";

/** What a host fills in both when listing and when editing a unit; `fields` says what is wrong. */
function readDetails(body: Record<string, unknown>, type: ListingType | null) {
  const title = str(body.title, 120);
  const nightlyRatePhp = type === "stay" ? int(body.nightlyRatePhp, 500, 200_000) : null;
  const cleaningFeePhp = type === "stay" ? int(body.cleaningFeePhp, 0, 20_000) : 0;
  const monthlyRentPhp = type === "rent" ? int(body.monthlyRentPhp, 5_000, 2_000_000) : null;
  const salePricePhp = type === "sale" ? int(body.salePricePhp, 500_000, 2_000_000_000) : null;
  const maxGuests = int(body.maxGuests, 1, 20);
  const bedrooms = int(body.bedrooms, 0, 10);
  const numberRaw = typeof body.unitNumber === "string" ? body.unitNumber.trim() : "";

  const fields: Record<string, string> = {};
  if (!title) fields.title = "Add a listing title";
  if (type === "stay" && !nightlyRatePhp) fields.nightlyRatePhp = "Nightly rate must be ₱500–₱200,000";
  if (type === "stay" && cleaningFeePhp === null) fields.cleaningFeePhp = "Cleaning fee must be ₱0–₱20,000";
  if (type === "rent" && !monthlyRentPhp) fields.monthlyRentPhp = "Monthly rent must be ₱5,000–₱2,000,000";
  if (type === "sale" && !salePricePhp) fields.salePricePhp = "Sale price must be at least ₱500,000";
  if (!maxGuests) fields.maxGuests = "Guests must be 1–20";
  if (bedrooms === null) fields.bedrooms = "Bedrooms must be 0–10";
  if (numberRaw && !/^[\p{L}\p{N}][\p{L}\p{N} .#/-]{0,19}$/u.test(numberRaw)) fields.unitNumber = "Unit number: up to 20 letters and digits";
  const details =
    title && maxGuests && bedrooms !== null && cleaningFeePhp !== null && Object.keys(fields).length === 0
      ? { title, nightlyRatePhp, cleaningFeePhp, monthlyRentPhp, salePricePhp, maxGuests, bedrooms, unitNumber: numberRaw || null }
      : null;
  return { details, fields };
}

/** The signed-in host's units with all their blocks (any source). */
export async function GET() {
  try {
    const repo = getRepo();
    const hostId = await requireHost(repo);
    const [towers, units] = await Promise.all([repo.listTowers(), repo.listUnitsByHost(hostId)]);
    const ids = units.map((u) => u.id);
    const [blocks, inquiries, bookings] = ids.length ? await Promise.all([repo.listBlocks(ids), repo.listInquiries(ids), repo.listHostBookings(ids)]) : [[], [], []];
    return Response.json({ mode: repo.mode, towers, units, blocks, inquiries, bookings });
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Create a unit in a listed tower (towerId) or in any named building of the map (buildingId, with
 * totalFloors as the host knows it). Name and coordinates come from the tower or the map, never from the client.
 */
export async function POST(request: Request) {
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body", 400);
  try {
    const repo = getRepo();
    const hostId = await requireHost(repo);
    const towerId = str(body.towerId, 100);
    const buildingId = str(body.buildingId, 40);
    const building = !towerId && buildingId ? await findBuilding(buildingId) : null;
    const listed = towerId ? await repo.getTower(towerId) : building ? await repo.getTower(towerIdFor(building)) : null;
    const newFloors = building && !listed ? (body.totalFloors === undefined || body.totalFloors === "" ? Math.min(120, floorsOf(building).floors) : int(body.totalFloors, 1, 120)) : null;
    // the building the unit is in: one with listings, or a new one with its number of floors
    const place = listed ? { floors: listed.total_floors } : building ? { floors: newFloors ?? 120 } : null;
    const listingType = body.listingType === "rent" || body.listingType === "sale" ? body.listingType : body.listingType === "stay" || body.listingType === undefined ? "stay" : null;
    const floorNumber = int(body.floorNumber, 1, place?.floors ?? 200);
    const areaRaw = body.floorAreaSqm;
    const floorAreaSqm = areaRaw === undefined || areaRaw === null || areaRaw === "" ? null : int(areaRaw, 10, 2_000);
    const viewOrientation = str(body.viewOrientation, 80);
    const icalRaw = listingType === "stay" && typeof body.airbnbIcalUrl === "string" ? body.airbnbIcalUrl.trim() : "";
    const amenities = Array.isArray(body.amenities)
      ? body.amenities.filter((a): a is string => typeof a === "string" && a.length <= 40).slice(0, 30)
      : [];

    const { details, fields } = readDetails(body, listingType);
    if (!place) fields.towerId = "Pick a building";
    if (building && !listed && !newFloors) fields.totalFloors = "The building must have 1–120 floors";
    if (!listingType) fields.listingType = "Pick stay, rent or sale";
    if (!floorNumber) fields.floorNumber = place ? `Floor must be 1–${place.floors}` : "Enter a floor";
    if (areaRaw !== undefined && areaRaw !== null && areaRaw !== "" && !floorAreaSqm) fields.floorAreaSqm = "Floor area must be 10–2,000 sqm";
    if (!viewOrientation) fields.viewOrientation = "Pick a view orientation";
    if (icalRaw) {
      try {
        resolveFeedUrl(icalRaw, "http://localhost", repo.mode === "mock");
      } catch (e) {
        fields.airbnbIcalUrl = e instanceof Error ? e.message : "Invalid URL";
      }
    }
    if (Object.keys(fields).length > 0 || !details || !place || !listingType || !floorNumber || !viewOrientation) {
      return jsonError("Please fix the highlighted fields", 422, { fields });
    }

    const tower = listed ?? (building && newFloors
      ? await repo.addTower({ hostId, id: towerIdFor(building), name: building.name, area: building.area, city: building.city, lat: building.lat, lng: building.lng, totalFloors: newFloors })
      : null);
    if (!tower) return jsonError("Pick a building", 422);
    const unit = await repo.createUnit({
      ...details, towerId: tower.id, hostId, listingType, floorNumber, viewOrientation, floorAreaSqm, amenities, airbnbIcalUrl: icalRaw || null,
    });
    // block what is already booked on Airbnb before anyone can book it here
    const synced = icalRaw ? await syncUnit(repo, { ...unit, airbnb_ical_url: icalRaw }, new URL(request.url).origin) : null;
    return Response.json({ unit, syncError: synced && !synced.ok ? synced.error : null }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

/** Change one of the signed-in host's own units: { unitId, title, prices, maxGuests, bedrooms, unitNumber }. */
export async function PATCH(request: Request) {
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body", 400);
  try {
    const repo = getRepo();
    const unit = await requireOwnedUnit(repo, str(body.unitId, 100) ?? "");
    const { details, fields } = readDetails(body, unit.listing_type);
    if (!details) return jsonError("Please fix the highlighted fields", 422, { fields });
    return Response.json({ unit: await repo.updateUnit(unit, details) });
  } catch (err) {
    return handleError(err);
  }
}

/** Take a listing down: { unitId }. */
export async function DELETE(request: Request) {
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body", 400);
  try {
    const repo = getRepo();
    await repo.deleteUnit(await requireOwnedUnit(repo, str(body.unitId, 100) ?? ""));
    return Response.json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}
