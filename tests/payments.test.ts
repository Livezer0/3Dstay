import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openCheckout, settleOpen, type Gateway, type GatewaySession, type PaymentStore } from "@/lib/payments";
import { isSignedByPaymongo, paymongo } from "@/lib/paymongo";

const PRICE = 350_000;
const BOOKING = { id: "b1", total_php: PRICE / 100, check_in: "2030-01-01", check_out: "2030-01-02" };

/** The provider and the database in memory; the database's own rules are tested by supabase/check-security.sql. */
class World {
  sessions = new Map<string, GatewaySession>();
  open = new Map<string, { id: string; bookingId: string; url: string; createdAt: string }>();
  status: "unpaid" | "paid" | "expired" = "unpaid";
  paidWith: string | null = null;
  refunds = new Map<string, "due" | "sending" | "sent" | "failed">();
  sentBack: string[] = [];
  refundsWork = true;
  /** Runs when a page is closed at the provider. */
  onExpire: (id: string) => void = () => undefined;

  pay(id: string, reference: string, centavos = PRICE) {
    const s = this.sessions.get(id);
    if (!s?.active) throw new Error("This page is closed");
    s.payments.push({ reference, centavos });
    s.active = false;
  }

  gateway: Gateway = {
    provider: "fake",
    createSession: async ({ bookingId }) => {
      const id = `cs_${this.sessions.size + 1}`;
      this.sessions.set(id, { id, url: `https://pay.test/${id}`, active: true, bookingId, payments: [] });
      return structuredClone(this.sessions.get(id)!);
    },
    getSession: async (id) => structuredClone(this.sessions.get(id)!),
    expireSession: async (id) => {
      this.onExpire(id);
      const s = this.sessions.get(id)!;
      if (!s.active) throw new Error("already paid");
      s.active = false;
    },
    refund: async ({ reference }) => {
      if (!this.refundsWork) throw new Error("not enough balance");
      this.sentBack.push(reference);
      return `ref_${reference}`;
    },
  };

  store: PaymentStore = {
    openSessions: async (bookingId) => [...this.open.values()].filter((s) => !bookingId || s.bookingId === bookingId),
    addSession: async (id, bookingId, url) => (this.open.set(id, { id, bookingId, url, createdAt: new Date().toISOString() }), true),
    closeSession: async (id) => void this.open.delete(id),
    isUnpaid: async () => this.status === "unpaid",
    record: async (_b, _p, { reference, centavos }) => {
      if (this.paidWith === reference) return "paid";
      if (this.status === "unpaid" && centavos === PRICE) {
        this.status = "paid";
        this.paidWith = reference;
        return "paid";
      }
      if (!this.refunds.has(reference)) this.refunds.set(reference, "due");
      return "refund";
    },
    claimRefund: async (_p, reference) => {
      if (!["due", "failed"].includes(this.refunds.get(reference) ?? "")) return null;
      this.refunds.set(reference, "sending");
      return { centavos: PRICE };
    },
    finishRefund: async (_p, reference, r) => void this.refunds.set(reference, r.sent ? "sent" : "failed"),
  };

  checkout = () => openCheckout(this.store, this.gateway, BOOKING, "Unit", "https://site.test");
  settle = () => settleOpen(this.store, this.gateway);
}

let w: World;
beforeEach(() => {
  w = new World();
});

describe("payments", () => {
  it("marks the booking paid, once", async () => {
    expect(await w.checkout()).toBe("https://pay.test/cs_1");
    w.pay("cs_1", "pay_1");
    await w.settle();
    await w.settle();
    expect(w.status).toBe("paid");
    expect(w.open.size).toBe(0);
    expect(w.refunds.size).toBe(0);
  });

  it("opens the same page again instead of a second one", async () => {
    expect(await w.checkout()).toBe(await w.checkout());
    expect(w.sessions.size).toBe(1);
  });

  it("offers no page for a booking that is already paid", async () => {
    await w.checkout();
    w.pay("cs_1", "pay_1");
    expect(await w.checkout()).toBeNull();
    expect(w.status).toBe("paid");
  });

  it("sends a late payment back, once", async () => {
    await w.checkout();
    w.pay("cs_1", "pay_1");
    w.status = "expired";
    await w.settle();
    await w.settle();
    expect(w.status).toBe("expired");
    expect(w.sentBack).toEqual(["pay_1"]);
    expect(w.refunds.get("pay_1")).toBe("sent");
  });

  it("closes the page of a booking that ran out", async () => {
    await w.checkout();
    w.status = "expired";
    await w.settle();
    expect(w.sessions.get("cs_1")?.active).toBe(false);
    expect(w.open.size).toBe(0);
  });

  it("catches a payment made at the very moment the page is closed", async () => {
    await w.checkout();
    w.status = "expired";
    w.onExpire = (id) => w.pay(id, "pay_1");
    await w.settle();
    expect(w.open.size).toBe(1); // looked at again
    await w.settle();
    expect(w.sentBack).toEqual(["pay_1"]);
  });

  it("keeps a refund that failed for the admin", async () => {
    await w.checkout();
    w.pay("cs_1", "pay_1");
    w.status = "expired";
    w.refundsWork = false;
    await w.settle();
    expect(w.refunds.get("pay_1")).toBe("failed");
  });

  it("does not take the wrong amount for payment", async () => {
    await w.checkout();
    w.pay("cs_1", "pay_1", 100);
    await w.settle();
    expect(w.status).toBe("unpaid");
    expect(w.sentBack).toEqual(["pay_1"]);
  });
});

describe("PayMongo", () => {
  const sign = (text: string) => createHmac("sha256", "whsk_x").update(text).digest("hex");

  it("believes only messages signed with our secret", () => {
    const body = '{"data":1}';
    expect(isSignedByPaymongo(`t=1700000000,te=${sign(`1700000000.${body}`)},li=`, body, "whsk_x")).toBe(true);
    expect(isSignedByPaymongo(`t=1700000000,te=,li=${sign(`1700000000.${body}`)}`, body, "whsk_x")).toBe(true);
    expect(isSignedByPaymongo(`t=1700000001,te=${sign(`1700000000.${body}`)},li=`, body, "whsk_x")).toBe(false);
    expect(isSignedByPaymongo(`t=1700000000,te=${sign(`1700000000.${body}`)},li=`, `${body} `, "whsk_x")).toBe(false);
    expect(isSignedByPaymongo(null, body, "whsk_x")).toBe(false);
    expect(isSignedByPaymongo("t=1,te=,li=", body, "whsk_x")).toBe(false);
  });

  it("counts only money that really came in, each payment once", async () => {
    vi.stubEnv("PAYMONGO_SECRET_KEY", "sk_test_abcdefghijklmnop");
    const p = (id: string, status: string) => ({ id, attributes: { status, amount: PRICE, currency: "PHP" } });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      data: { id: "cs_1", attributes: { status: "active", checkout_url: "https://c", metadata: { booking_id: "b1" }, payments: [p("pay_1", "paid"), p("pay_2", "failed")], payment_intent: { attributes: { payments: [p("pay_1", "paid")] } } } },
    })));
    expect(await paymongo.getSession("cs_1")).toEqual({ id: "cs_1", url: "https://c", active: true, bookingId: "b1", payments: [{ reference: "pay_1", centavos: PRICE }] });
  });

  it("uses no live key unless it is allowed", async () => {
    vi.stubEnv("PAYMONGO_SECRET_KEY", "sk_live_abcdefghijklmnop");
    await expect(paymongo.getSession("cs_1")).rejects.toThrow("not set up");
  });
});
