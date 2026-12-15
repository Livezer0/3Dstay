"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { PoiTags } from "@/components/discovery/TowerPanels";
import { formatDate, isRangeFree } from "@/lib/dates";
import { floorHeightMeters } from "@/lib/filters";
import { saveToken } from "@/lib/guest-tokens";
import { formatPhp, quote } from "@/lib/pricing";
import type { Booking, DateRange, Tower, Unit } from "@/lib/types";
import { AvailabilityCalendar } from "./AvailabilityCalendar";

export interface UnitBookingProps {
  unit: Unit;
  tower: Tower;
  blocked: DateRange[];
  initialCheckIn: string | null;
  initialCheckOut: string | null;
  initialGuests: number;
}

type FieldErrors = Partial<Record<"checkIn" | "checkOut" | "guests" | "guestName" | "guestEmail" | "guestPhone" | "idDocument", string>>;

function isFieldErrors(v: unknown): v is FieldErrors {
  return typeof v === "object" && v !== null && Object.values(v).every((x) => typeof x === "string");
}

export function UnitBooking({ unit, tower, blocked, initialCheckIn, initialCheckOut, initialGuests }: UnitBookingProps) {
  const router = useRouter();
  const validInitial =
    initialCheckIn && initialCheckOut && initialCheckOut > initialCheckIn && isRangeFree(initialCheckIn, initialCheckOut, blocked);
  const [range, setRange] = useState<{ checkIn: string | null; checkOut: string | null }>({
    checkIn: validInitial ? initialCheckIn : null,
    checkOut: validInitial ? initialCheckOut : null,
  });
  const [guests, setGuests] = useState(initialGuests);
  const [photo, setPhoto] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const q = range.checkIn && range.checkOut ? quote(unit.nightly_rate_php, unit.cleaning_fee_php, range.checkIn, range.checkOut) : null;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!range.checkIn || !range.checkOut) {
      setError("Select your check-in and check-out dates on the calendar.");
      return;
    }
    const form = new FormData(e.currentTarget);
    form.set("unitId", unit.id);
    form.set("checkIn", range.checkIn);
    form.set("checkOut", range.checkOut);
    form.set("guests", String(guests));
    setSubmitting(true);
    setError(null);
    setFieldErrors({});
    try {
      const res = await fetch("/api/bookings", { method: "POST", body: form });
      const body: unknown = await res.json();
      if (!res.ok) {
        const obj = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
        setError(typeof obj.error === "string" ? obj.error : "Booking failed. Please try again.");
        if (isFieldErrors(obj.fields)) setFieldErrors(obj.fields);
        if (res.status === 409) router.refresh();
        return;
      }
      const booking = (body as { booking: Booking }).booking;
      saveToken(booking.access_token);
      router.push(`/trips?booked=${encodeURIComponent(booking.id)}`);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const inputCls = "mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none";

  return (
    <div className="mt-4">
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{unit.title}</h1>
      <p className="mt-1 text-neutral-600">
        {tower.name} · {tower.district}, {tower.city}
      </p>

      {/* Gallery */}
      <div className="mt-5 grid gap-2 md:grid-cols-[2fr_1fr]">
        <div className="relative aspect-[16/10] overflow-hidden rounded-3xl bg-neutral-200">
          <Image src={unit.photos[photo] ?? "/stays/living.svg"} alt={`${unit.title} photo ${photo + 1}`} fill priority sizes="(min-width: 768px) 66vw, 100vw" unoptimized className="object-cover" />
        </div>
        <div className="grid grid-cols-3 gap-2 md:grid-cols-1">
          {unit.photos.map((src, i) => (
            <button
              key={src + i}
              type="button"
              onClick={() => setPhoto(i)}
              className={`relative aspect-[16/10] overflow-hidden rounded-2xl ring-2 md:aspect-auto ${i === photo ? "ring-neutral-900" : "ring-transparent"}`}
              aria-label={`Show photo ${i + 1}`}
            >
              <Image src={src} alt="" fill sizes="200px" unoptimized className="object-cover" />
            </button>
          ))}
        </div>
      </div>

      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_400px]">
        <div className="space-y-8">
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-sky-100 px-3 py-1 text-sm font-medium text-sky-900">
              🏙️ Floor {unit.floor_number} of {tower.total_floors} · ~{floorHeightMeters(unit.floor_number)} m up
            </span>
            <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-900">🧭 {unit.view_orientation}</span>
            <span className="rounded-full bg-neutral-100 px-3 py-1 text-sm font-medium text-neutral-800">
              {unit.bedrooms === 0 ? "Studio" : `${unit.bedrooms} bedroom${unit.bedrooms > 1 ? "s" : ""}`} · up to {unit.max_guests} guests
            </span>
          </div>

          <section>
            <h2 className="mb-3 text-lg font-semibold">Nearby</h2>
            <PoiTags pois={tower.nearby_pois} />
          </section>

          <section>
            <h2 className="mb-3 text-lg font-semibold">Amenities</h2>
            <ul className="grid grid-cols-2 gap-2 text-sm text-neutral-700 sm:grid-cols-3">
              {unit.amenities.map((a) => (
                <li key={a} className="flex items-center gap-2"><span className="text-emerald-600" aria-hidden>✓</span>{a}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-semibold">Availability</h2>
            <div className="rounded-3xl border border-neutral-200 bg-white p-4">
              <AvailabilityCalendar blocked={blocked} checkIn={range.checkIn} checkOut={range.checkOut} onChange={setRange} />
            </div>
            <p className="mt-2 text-xs text-neutral-500">Struck-through dates are booked or blocked by the host. Checkout is at 11:00 AM; you can check out the morning another stay begins.</p>
          </section>
        </div>

        {/* Booking card */}
        <form onSubmit={onSubmit} className="h-fit space-y-4 rounded-3xl border border-neutral-200 bg-white p-5 shadow-lg lg:sticky lg:top-6" noValidate>
          <p className="text-xl">
            <span className="font-semibold">{formatPhp(unit.nightly_rate_php)}</span>
            <span className="text-base text-neutral-500"> / night</span>
          </p>

          <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-neutral-300 text-sm">
            <div className="border-r border-neutral-300 p-2.5">
              <p className="text-[11px] font-semibold uppercase text-neutral-500">Check-in</p>
              <p>{range.checkIn ? formatDate(range.checkIn, { weekday: "short", month: "short", day: "numeric" }) : "Add date"}</p>
            </div>
            <div className="p-2.5">
              <p className="text-[11px] font-semibold uppercase text-neutral-500">Check-out</p>
              <p>{range.checkOut ? formatDate(range.checkOut, { weekday: "short", month: "short", day: "numeric" }) : "Add date"}</p>
            </div>
          </div>
          {(fieldErrors.checkIn || fieldErrors.checkOut) && <p className="text-sm text-rose-600">{fieldErrors.checkIn ?? fieldErrors.checkOut}</p>}

          <label className="block text-sm font-medium">
            Guests
            <select value={guests} onChange={(e) => setGuests(Number(e.target.value))} className={inputCls}>
              {Array.from({ length: unit.max_guests }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n} guest{n > 1 ? "s" : ""}</option>
              ))}
            </select>
          </label>

          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold">Guest details (for the condo PMO)</legend>
            <label className="block text-sm">
              Full name (as on ID)
              <input name="guestName" required autoComplete="name" className={inputCls} />
              {fieldErrors.guestName && <span className="text-xs text-rose-600">{fieldErrors.guestName}</span>}
            </label>
            <label className="block text-sm">
              Email
              <input name="guestEmail" type="email" required autoComplete="email" className={inputCls} />
              {fieldErrors.guestEmail && <span className="text-xs text-rose-600">{fieldErrors.guestEmail}</span>}
            </label>
            <label className="block text-sm">
              Mobile number
              <input name="guestPhone" type="tel" required autoComplete="tel" placeholder="+63 917 123 4567" className={inputCls} />
              {fieldErrors.guestPhone && <span className="text-xs text-rose-600">{fieldErrors.guestPhone}</span>}
            </label>
            <label className="block text-sm">
              Valid government ID
              <input name="idDocument" type="file" required accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" className="mt-1 block w-full text-sm file:mr-3 file:rounded-full file:border-0 file:bg-neutral-900 file:px-3 file:py-1.5 file:text-white" />
              <span className="mt-1 block text-xs text-neutral-500">Required by building PMOs for lobby authorization. JPG, PNG, HEIC or PDF up to 5 MB. Shared only with the host/PMO.</span>
              {fieldErrors.idDocument && <span className="text-xs text-rose-600">{fieldErrors.idDocument}</span>}
            </label>
          </fieldset>

          {q && (
            <dl className="space-y-1.5 border-t border-neutral-200 pt-3 text-sm">
              <div className="flex justify-between"><dt>{formatPhp(q.nightlyRate)} × {q.nights} night{q.nights > 1 ? "s" : ""}</dt><dd>{formatPhp(q.subtotal)}</dd></div>
              <div className="flex justify-between"><dt>Cleaning fee</dt><dd>{formatPhp(q.cleaningFee)}</dd></div>
              <div className="flex justify-between"><dt>Platform fee <span className="rounded bg-emerald-100 px-1 text-[11px] font-semibold text-emerald-800">0% launch promo</span></dt><dd>{formatPhp(q.platformFee)}</dd></div>
              <div className="flex justify-between border-t border-neutral-200 pt-2 text-base font-semibold"><dt>Total</dt><dd>{formatPhp(q.total)}</dd></div>
            </dl>
          )}

          <div className="flex gap-3 rounded-2xl bg-emerald-50 p-3 text-emerald-900">
            <span className="text-xl" aria-hidden>🛡️</span>
            <p className="text-sm"><strong>Payment Protected</strong> — Held safely until 24 hours after check-in</p>
          </div>

          {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

          <button type="submit" disabled={submitting || !q} className="w-full rounded-xl bg-rose-500 py-3 font-semibold text-white transition hover:bg-rose-600 disabled:cursor-not-allowed disabled:opacity-50">
            {submitting ? "Reserving…" : q ? `Reserve · ${formatPhp(q.total)}` : "Select dates to reserve"}
          </button>
          <p className="text-center text-xs text-neutral-500">Dates are held for you as soon as you reserve.</p>
        </form>
      </div>
    </div>
  );
}
