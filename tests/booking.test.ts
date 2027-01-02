import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockRepo } from "@/lib/repo/mock";
import { bookingInput, freshDemo, stayUnits } from "./helpers";

beforeEach(freshDemo);

describe("booking", () => {
  it("holds the dates and lets the next guest arrive on the checkout day", async () => {
    const [u] = await stayUnits();
    const b = await mockRepo.createBooking(bookingInput(u.id, 0, 3));
    expect(b.payment_status).toBe("pending_payment");
    expect(b.nights).toBe(3);
    await expect(mockRepo.createBooking(bookingInput(u.id, 2, 4, "ben"))).rejects.toMatchObject({ code: "dates_unavailable" });
    await expect(mockRepo.createBooking(bookingInput(u.id, 3, 4, "ben"))).resolves.toBeTruthy();
  });

  it("refuses a blank name, a missing ID and too many guests", async () => {
    const [u] = await stayUnits();
    await expect(mockRepo.createBooking(bookingInput(u.id, 0, 1, "ana", { guestName: "  " }))).rejects.toMatchObject({ code: "invalid_guest" });
    await expect(mockRepo.createBooking(bookingInput(u.id, 0, 1, "ana", { idDocumentPath: "" }))).rejects.toMatchObject({ code: "invalid_guest" });
    await expect(mockRepo.createBooking(bookingInput(u.id, 0, 1, "ana", { guests: u.max_guests + 1 }))).rejects.toMatchObject({ code: "too_many_guests" });
  });

  it("lets one visitor hold two unpaid stays, whatever unit or way of writing the email", async () => {
    const [u, v, w] = await stayUnits();
    await mockRepo.createBooking(bookingInput(u.id, 0, 1));
    await mockRepo.createBooking(bookingInput(v.id, 0, 1, "ana", { guestEmail: "Ana+2@test.dev", guestPhone: "09990000001" }));
    await expect(mockRepo.createBooking(bookingInput(w.id, 0, 1, "ana", { guestPhone: "09990000002" }))).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("lets a unit be held unpaid by three visitors at most, and counts again once time runs out", async () => {
    const [u] = await stayUnits();
    for (const [i, who] of ["a", "b", "c"].entries()) await mockRepo.createBooking(bookingInput(u.id, i, i + 1, who));
    await expect(mockRepo.createBooking(bookingInput(u.id, 5, 6, "d"))).rejects.toMatchObject({ code: "rate_limited" });
    vi.useFakeTimers({ now: Date.now() + 31 * 60_000 });
    try {
      await expect(mockRepo.createBooking(bookingInput(u.id, 0, 1, "d"))).resolves.toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the dates again when an unpaid booking is cancelled", async () => {
    const [u] = await stayUnits();
    const b = await mockRepo.createBooking(bookingInput(u.id, 0, 2));
    await mockRepo.applyGuestAction(b.id, b.access_token, "cancel");
    await expect(mockRepo.createBooking(bookingInput(u.id, 0, 2, "ben"))).resolves.toBeTruthy();
  });

  it("changes nothing without the booking's own token", async () => {
    const [u] = await stayUnits();
    const b = await mockRepo.createBooking(bookingInput(u.id, 0, 2));
    await expect(mockRepo.applyGuestAction(b.id, "wrong", "cancel")).rejects.toMatchObject({ code: "not_found" });
  });

  it("shows the unit number to guests who paid, and to nobody else", async () => {
    const [u] = await stayUnits();
    const b = await mockRepo.createBooking(bookingInput(u.id, 0, 2));
    expect(u.unit_number).toBeNull();
    expect((await mockRepo.listUnitNumbers([b.access_token])).size).toBe(0);
    await mockRepo.applyGuestAction(b.id, b.access_token, "pay");
    expect((await mockRepo.listUnitNumbers([b.access_token])).get(b.id)).toBeTruthy();
  });
});
