import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildIcal, parseIcal } from "@/lib/ical";
import { mockRepo } from "@/lib/repo/mock";
import { resolveFeedUrl, syncUnit } from "@/lib/sync";
import type { Unit } from "@/lib/types";
import { bookingInput, day, freshDemo, stayUnits } from "./helpers";

const compact = (d: string) => d.replaceAll("-", "");
const event = (uid: string, start: string, end: string) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART;VALUE=DATE:${start}\r\nDTEND;VALUE=DATE:${end}\r\nEND:VEVENT\r\n`;
const calendar = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`;

describe("reading a calendar", () => {
  it("goes by UID only: the same dates twice are two events, the same UID twice is one", () => {
    const { events } = parseIcal(calendar(event("a", "20300101", "20300103") + event("b", "20300101", "20300103") + event("a", "20300105", "20300106")));
    expect(events.map((e) => [e.uid, e.start, e.end])).toEqual([["a", "2030-01-05", "2030-01-06"], ["b", "2030-01-01", "2030-01-03"]]);
  });

  it("reports what it can't read", () => {
    const { events, problems } = parseIcal(calendar(event("a", "garbage", "20300103") + event("b", "20300101", "20300103")));
    expect(events).toHaveLength(1);
    expect(problems).toHaveLength(1);
  });

  it("exports our bookings and manual blocks, never what came from Airbnb", () => {
    const block = { unit_id: "u", start_date: "2030-01-01", end_date: "2030-01-03", booking_id: null, note: null };
    const out = buildIcal(
      [
        { ...block, id: "1", external_uid: "1", source: "native" },
        { ...block, id: "2", external_uid: "2", source: "manual" },
        { ...block, id: "3", external_uid: "3", source: "airbnb_ical" },
      ],
      { unitTitle: "T", domain: "x.test" },
    );
    expect(parseIcal(out).events.map((e) => e.uid)).toEqual(["native-1@x.test", "manual-2@x.test"]);
    expect(out).toContain("DTEND;VALUE=DATE:20300103"); // the checkout morning
  });

  it("only takes links of Airbnb itself", () => {
    expect(resolveFeedUrl("https://www.airbnb.com.ph/calendar/ical/1.ics", "http://x", false).hostname).toBe("www.airbnb.com.ph");
    for (const bad of ["http://www.airbnb.com/a", "https://airbnb.com.evil.test/a", "https://localhost/a", "/api/ical/demo-airbnb/x"]) {
      expect(() => resolveFeedUrl(bad, "http://x", false)).toThrow();
    }
  });
});

describe("syncing a unit", () => {
  let unit: Unit;
  const answer = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status, headers: { "content-type": "text/calendar" } })));
  const imported = async () => (await mockRepo.listBlocks([unit.id])).filter((b) => b.source === "airbnb_ical" && b.external_uid.startsWith("t-")).map((b) => b.external_uid).sort();
  const a = event("t-a", compact(day(0)), compact(day(2)));
  const b = event("t-b", compact(day(5)), compact(day(6)));

  beforeEach(async () => {
    freshDemo();
    unit = { ...(await stayUnits())[0], airbnb_ical_url: "https://www.airbnb.com/calendar/ical/1.ics" };
    answer(calendar(a + b));
    expect((await syncUnit(mockRepo, unit, "http://x")).ok).toBe(true);
  });

  it("blocks the imported nights and leaves the checkout day free", async () => {
    expect(await imported()).toEqual(["t-a", "t-b"]);
    await expect(mockRepo.createBooking(bookingInput(unit.id, 1, 2))).rejects.toMatchObject({ code: "dates_unavailable" });
    await expect(mockRepo.createBooking(bookingInput(unit.id, 2, 3))).resolves.toBeTruthy();
  });

  it("removes what is gone from a complete calendar", async () => {
    answer(calendar(a));
    expect((await syncUnit(mockRepo, unit, "http://x")).ok).toBe(true);
    expect(await imported()).toEqual(["t-a"]);
  });

  it("removes nothing when the calendar is cut off, unreadable or missing", async () => {
    for (const [body, status] of [[`BEGIN:VCALENDAR\r\n${a}`, 200], [calendar(a + event("t-c", "garbage", "x")), 200], ["", 200], ["oops", 500]] as const) {
      answer(body, status);
      expect((await syncUnit(mockRepo, unit, "http://x")).ok).toBe(false);
      expect(await imported()).toEqual(["t-a", "t-b"]);
    }
  });
});
