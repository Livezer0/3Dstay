import { handleError, jsonError, readJson, str } from "@/lib/api";
import { requireHost } from "@/lib/host";
import { getRepo } from "@/lib/repo";

/** POST { bookingId, action: "no_show" }: a host reports that a paid guest of their own unit never came. */
export async function POST(request: Request) {
  const body = await readJson(request);
  const bookingId = str(body?.bookingId, 64);
  if (!bookingId || body?.action !== "no_show") return jsonError("bookingId and a valid action are required", 400);
  try {
    const repo = getRepo();
    await requireHost(repo);
    await repo.reportNoShow(bookingId);
    return Response.json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}
