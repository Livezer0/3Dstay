import "server-only";
import type { PostgrestError } from "@supabase/supabase-js";
import { isSupabaseConfigured, paymongoKey, serviceRoleKey } from "@/lib/env";
import type { Gateway, PaymentStore } from "@/lib/payments";
import { paymongo } from "@/lib/paymongo";
import { getAdminSupabase } from "@/lib/supabase/server";
import { RepoError } from "./types";

function admin() {
  const client = getAdminSupabase();
  if (!client) throw new RepoError("payments_unavailable", "SUPABASE_SERVICE_ROLE_KEY is required for payments");
  return client;
}
function check(error: PostgrestError | null): void {
  if (!error) return;
  if (error.code === "PGRST202" || error.code === "PGRST205") throw new RepoError("db_error", "The database is out of date. Run supabase/schema.sql again in the Supabase SQL Editor.");
  throw new RepoError("db_error", error.message);
}

const store: PaymentStore = {
  async openSessions(bookingId) {
    let q = admin().from("payment_sessions").select("id,booking_id,checkout_url,created_at").is("closed_at", null).order("created_at").limit(200);
    if (bookingId) q = q.eq("booking_id", bookingId);
    const { data, error } = await q;
    check(error);
    return (data ?? []).map((r) => ({ id: String(r.id), bookingId: String(r.booking_id), url: String(r.checkout_url), createdAt: String(r.created_at) }));
  },
  async addSession(id, bookingId, url) {
    const { error } = await admin().from("payment_sessions").upsert({ id, booking_id: bookingId, checkout_url: url }, { onConflict: "id", ignoreDuplicates: true });
    if (error?.code === "23503" || error?.code === "22P02") return false;
    check(error);
    return true;
  },
  async closeSession(id) {
    check((await admin().from("payment_sessions").update({ closed_at: new Date().toISOString() }).eq("id", id)).error);
  },
  async isUnpaid(bookingId) {
    const { data, error } = await admin().from("bookings").select("payment_status,expires_at").eq("id", bookingId).maybeSingle();
    check(error);
    return data?.payment_status === "pending_payment" && (!data.expires_at || new Date(String(data.expires_at)) > new Date());
  },
  async record(bookingId, provider, p) {
    const { data, error } = await admin().rpc("record_payment", { p_id: bookingId, p_provider: provider, p_reference: p.reference, p_centavos: p.centavos });
    check(error);
    return data === "paid" ? "paid" : "refund";
  },
  async claimRefund(provider, reference) {
    const { data, error } = await admin().rpc("claim_refund", { p_provider: provider, p_reference: reference });
    check(error);
    const row: unknown = Array.isArray(data) ? data[0] : null;
    return typeof row === "object" && row !== null && "amount_centavos" in row ? { centavos: Number(row.amount_centavos) } : null;
  },
  async finishRefund(provider, reference, r) {
    const { error } = await admin().rpc("finish_refund", {
      p_provider: provider, p_reference: reference, p_sent: r.sent, p_refund_reference: r.sent ? r.refundReference : null, p_error: r.sent ? null : r.error,
    });
    check(error);
  },
};

/** Puts the payment of a booking that is to be refunded on the list of refunds. */
export async function queueBookingRefund(bookingId: string): Promise<void> {
  check((await admin().rpc("queue_booking_refund", { p_id: bookingId })).error);
}

/** Real payments, or null when they are not set up (always in demo mode). */
export function payments(): { store: PaymentStore; gateway: Gateway; test: boolean } | null {
  const key = paymongoKey();
  if (!isSupabaseConfigured() || !serviceRoleKey() || !key) return null;
  return { store, gateway: paymongo, test: key.startsWith("sk_test_") };
}
