"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { formatDate } from "@/lib/dates";
import { allowedActions, freeCancelUntil, payoutReleaseAt, STATUS_LABELS, STATUS_ORDER, type BookingAction } from "@/lib/payout";
import { formatPhp } from "@/lib/pricing";
import type { Booking, BookingWithUnit } from "@/lib/types";
import { useTrips } from "./useTrips";

type TripAction = "pay" | "check_in" | "dispute" | "cancel";

const ACTION_LABEL: Record<TripAction, string> = {
  pay: "Pay now (demo, no real money)",
  check_in: "Confirm I've checked in",
  dispute: "Report a problem",
  cancel: "Cancel booking",
};

const isTripAction = (a: BookingAction): a is TripAction => a in ACTION_LABEL;
const at = (iso: string | Date) => new Date(iso).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });

function StatusTimeline({ booking }: { booking: Booking }) {
  const aside = !STATUS_ORDER.includes(booking.payment_status); // disputed, cancelled, refunded, ...
  const reached = STATUS_ORDER.indexOf(booking.payment_status);
  return (
    <ol className="flex flex-wrap items-center gap-1 text-xs">
      {STATUS_ORDER.map((s, i) => {
        const done = !aside && i <= reached;
        return (
          <li key={s} className="flex items-center gap-1">
            <span className={`rounded-full px-2 py-0.5 font-medium ${done ? "bg-emerald-100 text-emerald-900" : "bg-neutral-100 text-neutral-500"}`}>
              {STATUS_LABELS[s]}
            </span>
            {i < STATUS_ORDER.length - 1 && <span className="text-neutral-300" aria-hidden>→</span>}
          </li>
        );
      })}
      {aside && <li className="rounded-full bg-rose-100 px-2 py-0.5 font-medium text-rose-900">{STATUS_LABELS[booking.payment_status]}</li>}
    </ol>
  );
}

function TripCard({ trip, demoPay, highlight, onChanged }: { trip: BookingWithUnit; demoPay: boolean; highlight: boolean; onChanged: () => void }) {
  const { booking, unit, tower } = trip;
  const [busy, setBusy] = useState<BookingAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const actions = allowedActions(booking).filter(isTripAction).filter((a) => a !== "pay" || demoPay);
  const releaseAt = payoutReleaseAt(booking);

  async function run(action: TripAction) {
    let reason: string | undefined;
    if (action === "dispute") {
      const r = window.prompt("What went wrong? Your payment stays frozen while we review.");
      if (r === null) return;
      reason = r;
    }
    if (action === "cancel" && !window.confirm(booking.payment_status === "pending_payment" ? "Cancel this booking? You have not paid anything." : "Cancel this booking for a full refund?")) return;
    setBusy(action);
    setError(null);
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(booking.id)}/status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: booking.access_token, action, reason }),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setError(body.error ?? "Action failed");
      }
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className={`rounded-3xl border bg-white p-5 shadow-sm ${highlight ? "border-emerald-400 ring-2 ring-emerald-200" : "border-neutral-200"}`}>
      {highlight && booking.payment_status === "pending_payment" && <p className="mb-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">🎉 Reserved! Your dates are blocked. Complete payment to secure your stay.</p>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{unit.title}</h2>
          <p className="text-sm text-neutral-600">
            {tower.name} · Floor {unit.floor_number} · {formatDate(booking.check_in, { weekday: "short", month: "short", day: "numeric" })} → {formatDate(booking.check_out, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}
          </p>
          <p className="text-sm text-neutral-600">{booking.nights} night{booking.nights > 1 ? "s" : ""} · {booking.guests} guest{booking.guests > 1 ? "s" : ""} · Ref {booking.id.slice(0, 8).toUpperCase()}</p>
        </div>
        <p className="text-lg font-semibold">{formatPhp(booking.total_php)}</p>
      </div>

      <div className="mt-4"><StatusTimeline booking={booking} /></div>

      {booking.payment_status === "pending_payment" && (
        <p className="mt-3 text-sm text-amber-800">
          {booking.expires_at && <>Not paid yet. Your dates are held until {at(booking.expires_at)}, then they open again. </>}
          {!demoPay && "Online payment is not open yet, so nothing can be paid now."}
        </p>
      )}
      {booking.payment_status === "paid_held_in_escrow" && (
        <p className="mt-3 text-sm text-emerald-800">🛡️ Your payment is held in escrow. The host is paid 24 hours after you check in. Free cancellation until {at(freeCancelUntil(booking))}.</p>
      )}
      {booking.payment_status === "no_show" && releaseAt && (
        <p className="mt-3 text-sm text-rose-700">You are marked as not having come. The host is paid {at(releaseAt)} unless you report a problem before then.</p>
      )}
      {booking.resolution_note && <p className="mt-3 text-sm text-neutral-700">Decision: “{booking.resolution_note}”</p>}
      {booking.payment_status === "checked_in" && releaseAt && (
        <p className="mt-3 text-sm text-neutral-700">Host payout releases {at(releaseAt)} unless you report a problem before then.</p>
      )}
      {booking.payment_status === "disputed" && (
        <p className="mt-3 text-sm text-rose-700">Payout frozen while our team reviews: “{booking.dispute_reason}”</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            disabled={busy !== null}
            onClick={() => run(a)}
            className={`rounded-full px-4 py-2 text-sm font-medium disabled:opacity-50 ${a === "dispute" || a === "cancel" ? "border border-rose-300 text-rose-700 hover:bg-rose-50" : "bg-neutral-900 text-white hover:bg-neutral-700"}`}
          >
            {busy === a ? "…" : ACTION_LABEL[a]}
          </button>
        ))}
        {booking.pmo_pass_generated ? (
          <Link href={`/trips/${encodeURIComponent(booking.id)}/pass`} className="rounded-full border border-neutral-300 px-4 py-2 text-sm font-medium hover:bg-neutral-50">
            🪪 PMO Guest Pass
          </Link>
        ) : booking.payment_status === "pending_payment" && (
          <span className="rounded-full border border-dashed border-neutral-300 px-4 py-2 text-sm text-neutral-500">PMO pass unlocks after payment</span>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p>}
    </li>
  );
}

export function TripsDashboard() {
  const booked = useSearchParams().get("booked");
  const { trips, demoPay, error, reload } = useTrips();

  if (trips === null) return <div className="h-48 animate-pulse rounded-3xl bg-neutral-200" />;
  return (
    <>
      {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {trips.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-neutral-300 p-10 text-center">
          <p className="text-neutral-600">No trips on this device yet.</p>
          <Link href="/" className="mt-4 inline-block rounded-full bg-rose-500 px-5 py-2 font-medium text-white">Explore the 3D map</Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {trips.map((t) => (
            <TripCard key={t.booking.id} trip={t} demoPay={demoPay} highlight={t.booking.id === booked} onChanged={reload} />
          ))}
        </ul>
      )}
    </>
  );
}
