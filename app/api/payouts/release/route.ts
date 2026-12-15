import { handleError, jsonError, isAuthorizedCron } from "@/lib/api";
import { getRepo } from "@/lib/repo";

/** Cron: release escrow for every booking checked in ≥ 24h ago and not disputed. */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return jsonError("Unauthorized", 401);
  try {
    const released = await getRepo().releaseDuePayouts(new Date());
    return Response.json({ released: released.map((b) => b.id) });
  } catch (err) {
    return handleError(err);
  }
}
