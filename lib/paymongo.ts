import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { paymongoKey } from "@/lib/env";
import type { Gateway, GatewaySession } from "@/lib/payments";

const API = "https://api.paymongo.com/v1";
/** Kinds of payment that can be refunded through the API to where they came from. */
const METHODS = ["gcash", "paymaya", "card"];

export class PaymongoError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "PaymongoError";
  }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

async function call(path: string, attributes?: Json, method = "POST"): Promise<Json> {
  const key = paymongoKey();
  if (!key) throw new PaymongoError("PayMongo is not set up", 503);
  const res = await fetch(API + path, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`, accept: "application/json", "content-type": "application/json" },
    body: attributes ? JSON.stringify({ data: { attributes } }) : undefined,
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const body = obj(await res.json().catch(() => null));
  if (!res.ok) {
    const details = list(body.errors).map((e) => text(obj(e).detail)).filter(Boolean).join(" · ");
    throw new PaymongoError(details || `PayMongo answered ${res.status}`, res.status);
  }
  return obj(body.data);
}

function readSession(data: Json): GatewaySession {
  const id = text(data.id);
  const a = obj(data.attributes);
  if (!id) throw new PaymongoError("PayMongo sent an answer that could not be read", 502);
  // the payments stand on the session itself and on its payment intent: read both, once each
  const found = [...list(a.payments), ...list(obj(obj(a.payment_intent).attributes).payments)].map(obj);
  const paid = new Map<string, number>();
  for (const p of found) {
    const at = obj(p.attributes);
    const ref = text(p.id);
    if (ref && at.status === "paid" && at.currency === "PHP" && typeof at.amount === "number") paid.set(ref, at.amount);
  }
  return {
    id,
    url: text(a.checkout_url),
    active: a.status === "active",
    bookingId: text(obj(a.metadata).booking_id) ?? text(a.reference_number),
    payments: [...paid].map(([reference, centavos]) => ({ reference, centavos })),
  };
}

export const paymongo: Gateway = {
  provider: "paymongo",
  async createSession({ bookingId, title, description, centavos, returnUrl, cancelUrl }) {
    return readSession(
      await call("/checkout_sessions", {
        line_items: [{ name: title.slice(0, 200), quantity: 1, amount: centavos, currency: "PHP" }],
        payment_method_types: METHODS,
        description,
        reference_number: bookingId,
        metadata: { booking_id: bookingId },
        success_url: returnUrl,
        cancel_url: cancelUrl,
        send_email_receipt: false,
        show_description: true,
        show_line_items: true,
      }),
    );
  },
  async getSession(id) {
    return readSession(await call(`/checkout_sessions/${encodeURIComponent(id)}`, undefined, "GET"));
  },
  async expireSession(id) {
    await call(`/checkout_sessions/${encodeURIComponent(id)}/expire`);
  },
  async refund({ reference, centavos }) {
    const data = await call("/refunds", { amount: centavos, payment_id: reference, reason: "requested_by_customer" });
    if (obj(data.attributes).status === "failed") throw new PaymongoError("PayMongo could not send the refund", 422);
    return text(data.id) ?? "";
  },
};

/**
 * Was this message signed with our webhook secret? The header holds "t=<time>,te=<test>,li=<live>", signed over
 * "<time>.<body>"; a bare signature over the body is accepted too. Even a signed message only says where to look:
 * what was paid is always asked from PayMongo.
 */
export function isSignedByPaymongo(header: string | null, body: string, secret: string): boolean {
  if (!header) return false;
  const parts = new Map(header.split(",").map((p) => [p.slice(0, p.indexOf("=")).trim(), p.slice(p.indexOf("=") + 1).trim()] as const));
  const time = parts.get("t");
  const signed = time ? `${time}.${body}` : body;
  const given = time ? [parts.get("te"), parts.get("li")] : [header.trim()];
  const want = createHmac("sha256", secret).update(signed).digest();
  return given.some((g) => {
    if (!g || !/^[0-9a-f]{64}$/i.test(g)) return false;
    return timingSafeEqual(Buffer.from(g, "hex"), want);
  });
}
