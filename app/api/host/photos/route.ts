import { handleError, jsonError, readJson, str } from "@/lib/api";
import { genuineFile } from "@/lib/files";
import { requireOwnedUnit } from "@/lib/host";
import { getRepo } from "@/lib/repo";
import { MAX_PHOTOS } from "@/lib/listing";

const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024;

/** Add one photo to a unit (form fields: unitId, photo). The dashboard shrinks photos before sending them. */
export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("Send the photo as a form", 400);
  }
  try {
    const repo = getRepo();
    const unit = await requireOwnedUnit(repo, str(form.get("unitId"), 100) ?? "");
    const photo = form.get("photo");
    if (!(photo instanceof File) || !TYPES.has(photo.type)) return jsonError("Photos must be JPEG, PNG or WebP", 422);
    if (photo.size === 0 || photo.size > MAX_BYTES) return jsonError("A photo can be up to 5 MB", 422);
    const genuine = await genuineFile(photo, TYPES);
    if (!genuine) return jsonError("This file is not a readable photo", 422);
    if (unit.photos.length >= MAX_PHOTOS) return jsonError(`A unit can have up to ${MAX_PHOTOS} photos`, 422);
    return Response.json({ unit: await repo.addUnitPhoto(unit, genuine) }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

/** Remove one photo: { unitId, url }. */
export async function DELETE(request: Request) {
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body", 400);
  try {
    const repo = getRepo();
    const unit = await requireOwnedUnit(repo, str(body.unitId, 100) ?? "");
    const url = unit.photos.find((p) => p === body.url);
    if (!url) return jsonError("Photo not found", 404);
    return Response.json({ unit: await repo.removeUnitPhoto(unit, url) });
  } catch (err) {
    return handleError(err);
  }
}
