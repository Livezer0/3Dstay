/** Date helpers. All dates are calendar dates "YYYY-MM-DD" in Asia/Manila; ranges are [start, end). */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

export function addDays(value: string, days: number): string {
  const d = parseIsoDate(value);
  d.setUTCDate(d.getUTCDate() + days);
  return toIsoDate(d);
}

export function nightsBetween(checkIn: string, checkOut: string): number {
  return Math.round((parseIsoDate(checkOut).getTime() - parseIsoDate(checkIn).getTime()) / 86_400_000);
}

/** Today's date in Manila (UTC+8, no DST). */
export function manilaToday(now: Date = new Date()): string {
  return toIsoDate(new Date(now.getTime() + 8 * 3_600_000));
}

/** Half-open overlap: [aStart, aEnd) ∩ [bStart, bEnd) ≠ ∅. Checkout morning never conflicts. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function isRangeFree(
  start: string,
  end: string,
  blocked: ReadonlyArray<{ start: string; end: string }>,
): boolean {
  return blocked.every((b) => !rangesOverlap(start, end, b.start, b.end));
}

/** True if the night starting on `date` is blocked. */
export function isNightBlocked(date: string, blocked: ReadonlyArray<{ start: string; end: string }>): boolean {
  return blocked.some((b) => b.start <= date && date < b.end);
}

export function formatDate(value: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  return parseIsoDate(value).toLocaleDateString("en-PH", { ...opts, timeZone: "UTC" });
}
