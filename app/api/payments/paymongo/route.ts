import { handleError, jsonError } from "@/lib/api";
import { paymongoWebhookSecret } from "@/lib/env";
import { settleSession } from "@/lib/payments";
import { isSignedByPaymongo } from "@/lib/paymongo";
import { payments } from "@/lib/repo/payments";

/**
 * PayMongo tells us that something was paid. The message only says which payment page to look at: what was paid, and
 * for which booking, is asked from PayMongo. An error makes PayMongo send the message again later.
 */
export async function POST(request: Request) {
  const secret = paymongoWebhookSecret();
  const pay = payments();
  if (!secret || !pay) return jsonError("Not set up", 503);
  const body = await request.text();
  if (!isSignedByPaymongo(request.headers.get("paymongo-signature") ?? request.headers.get("x-paymongo-signature"), body, secret)) {
    return jsonError("Bad signature", 401);
  }
  const id = /"(cs_[A-Za-z0-9_]{5,80})"/.exec(body)?.[1];
  if (!id) return Response.json({ ignored: true });
  try {
    const session = await pay.gateway.getSession(id);
    if (!session.bookingId || !(await pay.store.addSession(id, session.bookingId, session.url ?? ""))) return Response.json({ ignored: true });
    await settleSession(pay.store, pay.gateway, { id, bookingId: session.bookingId, url: session.url ?? "", createdAt: new Date().toISOString() });
    return Response.json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}
