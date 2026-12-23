/**
 * Minimal RFC 5545 iCalendar import/export for 2-way Airbnb sync.
 *
 * Invariants (see CLAUDE.md):
 *  - VEVENTs are identified strictly by UID. Never dedupe/match by date range.
 *  - DTEND is exclusive (the checkout morning is NOT a blocked night).
 *  - Export only native bookings + manual blocks; never re-export imported events.
 */
import { addDays, isIsoDate } from "./dates";
import type { BlockedDate } from "./types";

export interface IcalEvent {
  uid: string;
  start: string; // inclusive YYYY-MM-DD
  end: string; // exclusive YYYY-MM-DD
  summary: string | null;
}

export interface IcalParseResult {
  events: IcalEvent[];
  /** Left out on purpose: cancelled events. */
  skipped: { uid: string | null; reason: string }[];
  /** Events that could not be read. While there are any, nothing already blocked may be removed. */
  problems: { uid: string | null; reason: string }[];
}

/** Undo RFC 5545 line folding (CRLF/LF followed by a space or tab). */
function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function unescapeText(value: string): string {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

/** Parses "20250101", "20250101T140000Z", "20250101T140000" (optionally with TZID) to a calendar date. */
function parseIcalDate(value: string, params: Record<string, string>): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, hh, mi, ss, z] = m;
  const date = `${y}-${mo}-${d}`;
  if (!isIsoDate(date)) return null;
  if (!hh || params.VALUE === "DATE") return date;
  if (z) {
    // UTC timestamp -> Manila calendar date (UTC+8).
    const t = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mi), Number(ss)) + 8 * 3_600_000;
    return new Date(t).toISOString().slice(0, 10);
  }
  // Floating / TZID local time: the calendar date is what was written.
  return date;
}

interface ContentLine {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseLine(line: string): ContentLine | null {
  const colon = line.indexOf(":");
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const [rawName, ...rawParams] = head.split(";");
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: rawName.toUpperCase(), params, value };
}

export function parseIcal(text: string): IcalParseResult {
  const lines = unfold(text);
  if (!lines.some((l) => l.trim().toUpperCase() === "BEGIN:VCALENDAR")) {
    throw new Error("Not an iCalendar feed (missing BEGIN:VCALENDAR)");
  }
  if (lines.findLast((l) => l.trim())?.trim().toUpperCase() !== "END:VCALENDAR") {
    throw new Error("The calendar arrived incomplete (it stops before END:VCALENDAR). Nothing was changed");
  }

  const byUid = new Map<string, IcalEvent>();
  const skipped: IcalParseResult["skipped"] = [];
  const problems: IcalParseResult["problems"] = [];
  let current: Map<string, ContentLine> | null = null;
  let depth = 0; // nested components inside VEVENT (e.g. VALARM)

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      if (current) problems.push({ uid: current.get("UID")?.value.trim() || null, reason: "event without END:VEVENT" });
      current = new Map();
      depth = 0;
      continue;
    }
    if (!current) continue;
    if (upper.startsWith("BEGIN:")) {
      depth++;
      continue;
    }
    if (upper === "END:VEVENT") {
      const ev = current;
      current = null;
      const uid = ev.get("UID")?.value.trim() || null;
      const status = ev.get("STATUS")?.value.trim().toUpperCase();
      if (!uid) {
        problems.push({ uid: null, reason: "event without UID" });
        continue;
      }
      if (status === "CANCELLED") {
        skipped.push({ uid, reason: "cancelled" });
        continue;
      }
      const dtStart = ev.get("DTSTART");
      const dtEnd = ev.get("DTEND");
      const start = dtStart ? parseIcalDate(dtStart.value, dtStart.params) : null;
      if (!start) {
        problems.push({ uid, reason: "unreadable start date" });
        continue;
      }
      // DTEND is exclusive. All-day events without DTEND last one day (RFC 5545 §3.6.1), or DURATION if given.
      const duration = ev.get("DURATION")?.value.trim();
      const days = duration ? /^\+?P(?:(\d{1,3})W|(\d{1,4})D)$/i.exec(duration) : null;
      let end = dtEnd
        ? parseIcalDate(dtEnd.value, dtEnd.params)
        : duration
          ? days && addDays(start, days[1] ? Number(days[1]) * 7 : Number(days[2]))
          : addDays(start, 1);
      if (!end || end < start) {
        problems.push({ uid, reason: "unreadable end date" });
        continue;
      }
      if (end === start) end = addDays(start, 1);
      // only the first of a repeating event is blocked below: say so instead of passing it off as complete
      if (ev.has("RRULE")) problems.push({ uid, reason: "repeating event" });
      const summary = ev.get("SUMMARY")?.value;
      // Keyed by UID: a repeated UID replaces the earlier occurrence, never merges by dates.
      byUid.set(uid, { uid, start, end, summary: summary ? unescapeText(summary) : null });
      continue;
    }
    if (upper.startsWith("END:")) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth > 0) continue;
    const parsed = parseLine(line);
    if (parsed && !current.has(parsed.name)) current.set(parsed.name, parsed);
  }

  if (current) problems.push({ uid: null, reason: "event without END:VEVENT" });
  return { events: [...byUid.values()], skipped, problems };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Fold lines longer than 75 octets (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let chunk = "";
  let size = 0;
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length;
    const limit = out.length === 0 ? 75 : 74;
    if (size + len > limit) {
      out.push(chunk);
      chunk = "";
      size = 0;
    }
    chunk += ch;
    size += len;
  }
  out.push(chunk);
  return out.join("\r\n ");
}

const compact = (date: string) => date.replace(/-/g, "");

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export interface ExportOptions {
  unitTitle: string;
  domain: string;
  now?: Date;
}

/** Builds a feed with ONLY native bookings and manual blocks. Imported events are dropped. */
export function buildIcal(blocks: BlockedDate[], opts: ExportOptions): string {
  const now = opts.now ?? new Date();
  const exportable = blocks.filter((b) => b.source === "native" || b.source === "manual");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Manila3D Stays//Availability Export//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(`Manila3D Stays · ${opts.unitTitle}`)}`,
  ];
  for (const b of exportable) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${b.source}-${b.id}@${opts.domain}`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${compact(b.start_date)}`,
      `DTEND;VALUE=DATE:${compact(b.end_date)}`,
      `SUMMARY:${b.source === "native" ? "Reserved (Manila3D Stays)" : "Not available"}`,
      "TRANSP:OPAQUE",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
