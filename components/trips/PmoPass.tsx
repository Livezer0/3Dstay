"use client";

import { placeOf } from "@/lib/listing";
import Link from "next/link";
import { formatDate } from "@/lib/dates";
import { floorHeightMeters } from "@/lib/filters";
import { STATUS_LABELS } from "@/lib/payout";
import { useTrips } from "./useTrips";

export function PmoPass({ bookingId }: { bookingId: string }) {
  const { trips, error, reload } = useTrips();
  if (trips === null && error) return <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-700">{error} <button type="button" onClick={reload} className="font-medium underline">Try again</button></p>;
  if (trips === null) return <div className="h-96 animate-pulse rounded-3xl bg-neutral-200" />;
  const trip = trips.find((t) => t.booking.id === bookingId);
  if (!trip) {
    return <p className="rounded-xl bg-rose-50 p-4 text-rose-700">This pass isn&apos;t available on this device. Open it from the browser you booked with.</p>;
  }
  const { booking, unit, tower, unitNumber } = trip;
  if (!booking.pmo_pass_generated) {
    return <p className="rounded-xl bg-amber-50 p-4 text-amber-900">Your PMO pass is generated once payment is received. <Link className="underline" href="/trips">Back to trips</Link></p>;
  }
  const ref = booking.id.slice(0, 8).toUpperCase();
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-4 border-b border-dashed border-neutral-200 py-2 text-sm">
      <dt className="text-neutral-500">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );

  return (
    <>
      <div className="no-print mb-4 flex gap-2">
        <button type="button" onClick={() => window.print()} className="rounded-full bg-neutral-900 px-5 py-2 text-sm font-medium text-white">Print / Save as PDF</button>
        <Link href="/trips" className="rounded-full border border-neutral-300 px-5 py-2 text-sm font-medium">Back to trips</Link>
      </div>
      <article className="rounded-3xl border-2 border-neutral-900 bg-white p-6 print:rounded-none print:border">
        <header className="flex items-start justify-between gap-4 border-b-2 border-neutral-900 pb-4">
          <div>
            <p className="text-xs font-semibold tracking-widest text-neutral-500 uppercase">Condo PMO · Guest Authorization Pass</p>
            <h1 className="mt-1 text-2xl font-bold">{tower.name}</h1>
            <p className="text-sm text-neutral-600">{placeOf(tower)}</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-neutral-500">Booking ref</p>
            <p className="font-mono text-xl font-bold">{ref}</p>
          </div>
        </header>
        <dl className="mt-4">
          {row("Registered guest", booking.guest_name)}
          {row("Mobile", booking.guest_phone)}
          {row("Email", booking.guest_email)}
          {row("Number of guests", String(booking.guests))}
          {row("Unit number", unitNumber ?? "Not given yet: ask your host")}
          {row("Floor and listing", `Floor ${unit.floor_number} (~${floorHeightMeters(unit.floor_number)} m) · ${unit.title}`)}
          {row("Check-in", `${formatDate(booking.check_in, { weekday: "long", month: "long", day: "numeric", year: "numeric" })} · from 2:00 PM`)}
          {row("Check-out", `${formatDate(booking.check_out, { weekday: "long", month: "long", day: "numeric", year: "numeric" })} · by 11:00 AM`)}
          {row("Valid government ID", booking.guest_id_doc_url ? "Uploaded by the guest, not checked. Compare with the original ID" : "Not provided")}
          {row("Payment", STATUS_LABELS[booking.payment_status])}
        </dl>
        <p className="mt-5 text-sm text-neutral-700">
          The unit owner/authorized host requests that the above guest be granted lobby and elevator access for the dates shown.
          Please present this pass together with the original ID at the lobby reception.
        </p>
        <div className="mt-8 grid grid-cols-2 gap-8 text-center text-xs text-neutral-500">
          <div className="border-t border-neutral-400 pt-1">Unit owner / authorized host</div>
          <div className="border-t border-neutral-400 pt-1">PMO / Admin acknowledgement</div>
        </div>
        <p className="mt-6 text-center text-[11px] text-neutral-400">Issued by Manila3D Stays · {new Date(booking.paid_at ?? booking.created_at).toLocaleString("en-PH")}</p>
      </article>
    </>
  );
}
