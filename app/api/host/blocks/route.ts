import { handleError, jsonError, readJson, str } from "@/lib/api";
import { isIsoDate, nightsBetween } from "@/lib/dates";
import { requireOwnedUnit } from "@/lib/host";
import { getRepo } from "@/lib/repo";

/** POST { unitId, start, end (exclusive), note? } — manual host block. */
export async function POST(request: Request) {
  const body = await readJson(request);
  const unitId = str(body?.unitId, 100);
  const start = body?.start;
  const end = body?.end;
  if (!unitId || !isIsoDate(start) || !isIsoDate(end)) return jsonError("unitId, start and end are required", 400);
  if (nightsBetween(start, end) < 1) return jsonError("End must be after start", 422);
  if (nightsBetween(start, end) > 365) return jsonError("Blocks are limited to 365 nights", 422);
  try {
    const repo = getRepo();
    await requireOwnedUnit(repo, unitId);
    const block = await repo.addManualBlock(unitId, start, end, str(body?.note, 120));
    return Response.json({ block }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

/** DELETE ?unitId=&blockId= — only manual blocks can be removed. */
export async function DELETE(request: Request) {
  const params = new URL(request.url).searchParams;
  const unitId = str(params.get("unitId"), 100);
  const blockId = str(params.get("blockId"), 100);
  if (!unitId || !blockId) return jsonError("unitId and blockId are required", 400);
  try {
    const repo = getRepo();
    await requireOwnedUnit(repo, unitId);
    await repo.deleteManualBlock(unitId, blockId);
    return new Response(null, { status: 204 });
  } catch (err) {
    return handleError(err);
  }
}
