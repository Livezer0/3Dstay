import { handleError, jsonError, readJson, str } from "@/lib/api";
import { requireHost } from "@/lib/host";
import { ADMIN_ACTIONS, getRepo, type AdminAction } from "@/lib/repo";
import type { AdminCase } from "@/lib/types";

function isAdminAction(v: unknown): v is AdminAction {
  return typeof v === "string" && (ADMIN_ACTIONS as readonly string[]).includes(v);
}

/** Disputes to decide and refunds to send. The database lets only admins read them. */
export async function GET() {
  try {
    const repo = getRepo();
    await requireHost(repo); // signed in at all
    const [bookings, units, towers] = await Promise.all([repo.adminCases(), repo.listUnits(), repo.listTowers()]);
    const cases = bookings.map((b): AdminCase => {
      const { access_token, ...booking } = b; // with the token an admin could act as the guest
      void access_token;
      const unit = units.find((u) => u.id === b.unit_id);
      return { booking, unitTitle: unit?.title ?? "Removed unit", towerName: towers.find((t) => t.id === unit?.tower_id)?.name ?? "" };
    });
    return Response.json({ cases });
  } catch (err) {
    return handleError(err);
  }
}

/** POST { bookingId, action: "release" | "refund" | "refund_sent", note? } */
export async function POST(request: Request) {
  const body = await readJson(request);
  const bookingId = str(body?.bookingId, 64);
  const action = body?.action;
  if (!bookingId || !isAdminAction(action)) return jsonError("bookingId and a valid action are required", 400);
  try {
    const repo = getRepo();
    await requireHost(repo);
    await repo.adminSettle(bookingId, action, str(body?.note, 1000) ?? undefined);
    return Response.json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}
