import type { Booking } from "@/lib/types";

/** A payment page at the provider. */
export interface GatewaySession {
  id: string;
  url: string | null;
  /** The guest can still pay on it. */
  active: boolean;
  bookingId: string | null;
  /** Money that really came in. */
  payments: { reference: string; centavos: number }[];
}

export interface Gateway {
  readonly provider: string;
  createSession(input: { bookingId: string; title: string; description: string; centavos: number; returnUrl: string; cancelUrl: string }): Promise<GatewaySession>;
  getSession(id: string): Promise<GatewaySession>;
  expireSession(id: string): Promise<void>;
  /** Sends the whole payment back; returns the provider's reference of the refund. */
  refund(payment: { reference: string; centavos: number }): Promise<string>;
}

export interface OpenSession {
  id: string;
  bookingId: string;
  url: string;
  createdAt: string;
}

export interface PaymentStore {
  /** Pages that are not known to be finished, oldest first; of one booking or of all. */
  openSessions(bookingId?: string): Promise<OpenSession[]>;
  /** False when there is no such booking. Adding one twice does nothing. */
  addSession(id: string, bookingId: string, url: string): Promise<boolean>;
  closeSession(id: string): Promise<void>;
  /** The booking can still be paid for. */
  isUnpaid(bookingId: string): Promise<boolean>;
  /** "paid": it pays for the booking. "refund": it came too late, twice or in the wrong amount, and must go back. */
  record(bookingId: string, provider: string, payment: { reference: string; centavos: number }): Promise<"paid" | "refund">;
  /** Only one caller gets it; null for all others and once it is sent. */
  claimRefund(provider: string, reference: string): Promise<{ centavos: number } | null>;
  finishRefund(provider: string, reference: string, result: { sent: true; refundReference: string } | { sent: false; error: string }): Promise<void>;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : "Unknown error");
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sends one payment back. A failure stays on the admin's list with its reason; it is never retried by itself. */
export async function sendRefund(store: PaymentStore, gateway: Gateway, reference: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const claimed = await store.claimRefund(gateway.provider, reference);
  if (!claimed) return { ok: false, error: "This refund is already sent or being sent" };
  let refundReference: string;
  try {
    refundReference = await gateway.refund({ reference, centavos: claimed.centavos });
  } catch (e) {
    await store.finishRefund(gateway.provider, reference, { sent: false, error: message(e) });
    return { ok: false, error: message(e) };
  }
  await store.finishRefund(gateway.provider, reference, { sent: true, refundReference });
  return { ok: true };
}

async function recordAll(store: PaymentStore, gateway: Gateway, bookingId: string, session: GatewaySession): Promise<void> {
  for (const p of session.payments) {
    if ((await store.record(bookingId, gateway.provider, p)) === "refund") await sendRefund(store, gateway, p.reference);
  }
}

/**
 * Asks the provider what became of one payment page, and acts on it: a payment is recorded (or sent back), and a page
 * whose booking no longer waits for money is closed there, so nobody can pay on it by mistake.
 */
export async function settleSession(store: PaymentStore, gateway: Gateway, open: OpenSession, now: Date = new Date()): Promise<void> {
  let session = await gateway.getSession(open.id);
  await recordAll(store, gateway, open.bookingId, session);
  if (session.payments.length === 0) {
    if (await store.isUnpaid(open.bookingId)) {
      if (!session.active) await store.closeSession(open.id); // it ended there; the guest gets a new page
      return;
    }
    if (session.active) {
      try {
        await gateway.expireSession(open.id);
      } catch {
        // most likely someone is paying on it right now: look again next time, but not forever
        if (now.getTime() - new Date(open.createdAt).getTime() < 7 * DAY_MS) return;
      }
    }
    // someone may have paid between the first look and the closing
    session = await gateway.getSession(open.id);
    await recordAll(store, gateway, open.bookingId, session);
  }
  await store.closeSession(open.id);
}

/** Settles all open pages, or those of one booking. One that fails doesn't stop the others. */
export async function settleOpen(store: PaymentStore, gateway: Gateway, bookingId?: string): Promise<{ checked: number; failed: number; error: string | null }> {
  const open = await store.openSessions(bookingId);
  let failed = 0;
  let error: string | null = null;
  for (const s of open) {
    try {
      await settleSession(store, gateway, s);
    } catch (e) {
      failed++;
      error = message(e);
    }
  }
  return { checked: open.length, failed, error };
}

/** The page where the guest pays: the one they already opened, or a new one. */
export async function openCheckout(
  store: PaymentStore,
  gateway: Gateway,
  booking: Pick<Booking, "id" | "total_php" | "check_in" | "check_out">,
  unitTitle: string,
  siteOrigin: string,
): Promise<string | null> {
  const settled = await settleOpen(store, gateway, booking.id);
  if (settled.failed > 0) throw new Error(settled.error ?? "The payment provider can't be reached");
  if (!(await store.isUnpaid(booking.id))) return null;
  const [known] = await store.openSessions(booking.id);
  if (known) return known.url;
  const back = `${siteOrigin}/trips?booked=${encodeURIComponent(booking.id)}`;
  const session = await gateway.createSession({
    bookingId: booking.id,
    title: unitTitle,
    description: `Stay ${booking.check_in} to ${booking.check_out} · Ref ${booking.id.slice(0, 8).toUpperCase()}`,
    centavos: booking.total_php * 100,
    returnUrl: `${back}&paid=1`,
    cancelUrl: back,
  });
  if (!session.url) throw new Error("The payment provider sent no payment page");
  await store.addSession(session.id, booking.id, session.url);
  return session.url;
}
