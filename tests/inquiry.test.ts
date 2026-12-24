import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as book } from "@/app/api/bookings/route";
import { POST as inquire } from "@/app/api/inquiries/route";
import { mockRepo } from "@/lib/repo/mock";
import { bookingInput, day, freshDemo, stayUnits } from "./helpers";

beforeEach(() => {
  freshDemo();
  vi.stubEnv("NEXT_PUBLIC_ONLINE_BOOKING", "");
});

const send = (body: Record<string, unknown>) =>
  inquire(new Request("http://localhost/api/inquiries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Ana Cruz", email: "ana@test.dev", phone: "09171234567", message: "Parking?", ...body }),
  }));

describe("inquiries first", () => {
  it("sends the host the dates and guests, and leaves the dates open", async () => {
    const [u] = await stayUnits();
    const before = await mockRepo.listBlocks([u.id]);
    expect((await send({ unitId: u.id, checkIn: day(0), checkOut: day(2), guests: 1 })).status).toBe(201);
    expect(await mockRepo.listInquiries([u.id])).toMatchObject([{ check_in: day(0), check_out: day(2), guests: 1, message: "Parking?" }]);
    expect(await mockRepo.listBlocks([u.id])).toEqual(before);
  });

  it("refuses missing, reversed, too long or past dates, and too many guests", async () => {
    const [u] = await stayUnits();
    const ok = { unitId: u.id, checkIn: day(0), checkOut: day(2), guests: 1 };
    for (const wrong of [{ checkIn: null }, { checkOut: day(0) }, { checkOut: day(31) }, { checkIn: "2020-01-01", checkOut: "2020-01-02" }, { guests: u.max_guests + 1 }]) {
      expect((await send({ ...ok, ...wrong })).status).toBe(422);
    }
    expect(await mockRepo.listInquiries([u.id])).toEqual([]);
  });

  it("refuses dates that are taken", async () => {
    const [u] = await stayUnits();
    await mockRepo.createBooking(bookingInput(u.id, 0, 3));
    expect((await send({ unitId: u.id, checkIn: day(1), checkOut: day(2), guests: 1 })).status).toBe(409);
  });

  it("still takes inquiries about rentals, without dates", async () => {
    const rental = (await mockRepo.listUnits()).find((u) => u.listing_type === "rent");
    expect((await send({ unitId: rental?.id })).status).toBe(201);
    expect(await mockRepo.listInquiries([rental?.id ?? ""])).toMatchObject([{ check_in: null, guests: null }]);
  });

  it("takes no booking or ID while online booking is off, and no stay inquiry once it is on", async () => {
    const [u] = await stayUnits();
    expect((await book(new Request("http://localhost/api/bookings", { method: "POST", body: new FormData() }))).status).toBe(403);
    vi.stubEnv("NEXT_PUBLIC_ONLINE_BOOKING", "true");
    expect((await book(new Request("http://localhost/api/bookings", { method: "POST", body: new FormData() }))).status).toBe(422);
    expect((await send({ unitId: u.id, checkIn: day(0), checkOut: day(2), guests: 1 })).status).toBe(422);
  });
});
