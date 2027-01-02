import { handleError, isAuthorizedCron, jsonError } from "@/lib/api";
import { settleOpen } from "@/lib/payments";
import { payments } from "@/lib/repo/payments";

/** Cron: ask the provider about every open payment page. The running server does this by itself every minute. */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return jsonError("Unauthorized", 401);
  const pay = payments();
  if (!pay) return jsonError("Payments are not set up", 503);
  try {
    return Response.json(await settleOpen(pay.store, pay.gateway));
  } catch (err) {
    return handleError(err);
  }
}
