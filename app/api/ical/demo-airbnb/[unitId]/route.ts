import { addDays, manilaToday } from "@/lib/dates";
import { isSupabaseConfigured } from "@/lib/env";

/**
 * Mock-mode only: an Airbnb-style export feed so 2-way sync can be tried offline.
 * UIDs are stable per unit, so re-syncing updates rows instead of duplicating them.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/ical/demo-airbnb/[unitId]">) {
  if (isSupabaseConfigured()) return new Response("Not found", { status: 404 });
  const { unitId } = await ctx.params;
  // Reading the request keeps this handler dynamic (dates are relative to today).
  const seed = [...new URL(request.url).pathname].reduce((n, c) => n + c.charCodeAt(0), 0);
  const today = manilaToday();
  const compact = (d: string) => d.replace(/-/g, "");
  const events = [
    { uid: `demo-a-${unitId}@airbnb.com`, start: addDays(today, 20 + (seed % 5)), nights: 3, summary: "Reserved" },
    { uid: `demo-b-${unitId}@airbnb.com`, start: addDays(today, 34 + (seed % 3)), nights: 2, summary: "Airbnb (Not available)" },
  ];
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN",
    "CALSCALE:GREGORIAN",
    "VERSION:2.0",
    ...events.flatMap((e) => [
      "BEGIN:VEVENT",
      `DTEND;VALUE=DATE:${compact(addDays(e.start, e.nights))}`,
      `DTSTART;VALUE=DATE:${compact(e.start)}`,
      `UID:${e.uid}`,
      `SUMMARY:${e.summary}`,
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return new Response(lines.join("\r\n") + "\r\n", { headers: { "content-type": "text/calendar; charset=utf-8" } });
}
