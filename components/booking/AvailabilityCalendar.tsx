"use client";

import { useState } from "react";
import { addDays, isNightBlocked, isRangeFree, manilaToday, parseIsoDate, toIsoDate } from "@/lib/dates";
import type { DateRange } from "@/lib/types";

export interface AvailabilityCalendarProps {
  blocked: DateRange[];
  checkIn: string | null;
  checkOut: string | null;
  onChange: (range: { checkIn: string | null; checkOut: string | null }) => void;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function addMonths(first: string, n: number): string {
  const d = parseIsoDate(first);
  d.setUTCMonth(d.getUTCMonth() + n);
  return toIsoDate(d);
}

function monthDays(first: string): (string | null)[] {
  const d = parseIsoDate(first);
  const lead = d.getUTCDay();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let cur = first; cur.slice(0, 7) === first.slice(0, 7); cur = addDays(cur, 1)) cells.push(cur);
  return cells;
}

/**
 * Nights are [checkIn, checkOut). A date is disabled as check-in if its night is blocked.
 * While choosing checkout, a date is allowed if every night before it is free — so a guest
 * can check out on the morning another stay begins (DTEND-exclusive semantics).
 */
export function AvailabilityCalendar({ blocked, checkIn, checkOut, onChange }: AvailabilityCalendarProps) {
  const today = manilaToday();
  const [first, setFirst] = useState(monthStart(checkIn ?? today));
  const choosingCheckout = Boolean(checkIn && !checkOut);

  const isDisabled = (date: string): boolean => {
    if (date < today) return true;
    if (choosingCheckout && checkIn) {
      if (date <= checkIn) return isNightBlocked(date, blocked) || date < today;
      return !isRangeFree(checkIn, date, blocked);
    }
    return isNightBlocked(date, blocked);
  };

  const pick = (date: string) => {
    if (choosingCheckout && checkIn && date > checkIn && isRangeFree(checkIn, date, blocked)) {
      onChange({ checkIn, checkOut: date });
    } else {
      onChange({ checkIn: date, checkOut: null });
    }
  };

  const months = [first, addMonths(first, 1)];
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" onClick={() => setFirst(addMonths(first, -1))} disabled={first <= monthStart(today)} className="rounded-full px-3 py-1 text-lg text-neutral-700 hover:bg-neutral-100 disabled:opacity-30" aria-label="Previous month">‹</button>
        <p className="text-sm text-neutral-600" aria-live="polite">
          {choosingCheckout ? "Select check-out date" : checkIn && checkOut ? "Dates selected" : "Select check-in date"}
        </p>
        <button type="button" onClick={() => setFirst(addMonths(first, 1))} className="rounded-full px-3 py-1 text-lg text-neutral-700 hover:bg-neutral-100" aria-label="Next month">›</button>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        {months.map((m, idx) => (
          <div key={m} className={idx === 1 ? "hidden sm:block" : ""}>
            <p className="mb-2 text-center text-sm font-semibold text-neutral-900">
              {parseIsoDate(m).toLocaleDateString("en-PH", { month: "long", year: "numeric", timeZone: "UTC" })}
            </p>
            <div className="grid grid-cols-7 text-center text-xs text-neutral-400">
              {WEEKDAYS.map((w) => <div key={w} className="py-1">{w}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-y-1 text-center text-sm">
              {monthDays(m).map((date, i) => {
                if (!date) return <div key={`e${i}`} />;
                const disabled = isDisabled(date);
                const blockedNight = isNightBlocked(date, blocked) && date >= today;
                const isStart = date === checkIn;
                const isEnd = date === checkOut;
                const inRange = Boolean(checkIn && checkOut && date > checkIn && date < checkOut);
                return (
                  <button
                    key={date}
                    type="button"
                    disabled={disabled}
                    onClick={() => pick(date)}
                    aria-pressed={isStart || isEnd}
                    aria-label={`${date}${blockedNight ? ", unavailable" : ""}`}
                    className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full transition ${
                      isStart || isEnd
                        ? "bg-neutral-900 font-semibold text-white"
                        : inRange
                          ? "bg-rose-100 text-rose-900"
                          : disabled
                            ? `cursor-not-allowed text-neutral-300 ${blockedNight ? "line-through" : ""}`
                            : "text-neutral-800 hover:bg-neutral-100"
                    }`}
                  >
                    {Number(date.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {(checkIn || checkOut) && (
        <button type="button" onClick={() => onChange({ checkIn: null, checkOut: null })} className="mt-3 text-sm font-medium text-neutral-600 underline">
          Clear dates
        </button>
      )}
    </div>
  );
}
