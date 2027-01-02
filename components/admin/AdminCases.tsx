"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatDate } from "@/lib/dates";
import { STATUS_LABELS } from "@/lib/payout";
import { formatPhp } from "@/lib/pricing";
import { ask } from "@/lib/request";
import type { AdminCase, PendingRefund } from "@/lib/types";

type Action = "release" | "refund" | "refund_sent" | "send_refund";

const CONFIRM: Record<Action, string> = {
  release: "Pay the host? This can't be undone.",
  refund: "Refund the guest in full? This can't be undone.",
  send_refund: "Send the full payment back to the guest through PayMongo now?",
  refund_sent: "Was the money really sent back to the guest?",
};

function Case({ item, onChanged }: { item: AdminCase; onChanged: () => Promise<void> }) {
  const { booking, unitTitle, towerName } = item;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: Action) {
    if (!window.confirm(CONFIRM[action])) return;
    setBusy(true);
    setError(null);
    const res = await ask("/api/admin/cases", { method: "POST", json: { bookingId: booking.id, action, note } });
    if (!res.ok) setError(res.error);
    await onChanged();
    setBusy(false);
  }

  const button = "rounded-full px-4 py-2 text-sm font-medium disabled:opacity-50";
  return (
    <li className="rounded-3xl border border-neutral-200 bg-white p-5">
      <p className="text-lg font-semibold">{booking.guest_name} · {formatPhp(booking.total_php)}</p>
      <p className="text-sm text-neutral-600">{towerName} · {unitTitle} · {formatDate(booking.check_in)} → {formatDate(booking.check_out)} · Ref {booking.id.slice(0, 8).toUpperCase()}</p>
      <p className="text-sm text-neutral-600">{booking.guest_email} · {booking.guest_phone}</p>
      <p className="mt-2 text-sm font-medium">{STATUS_LABELS[booking.payment_status]}{booking.no_show_at ? " · the host reported a no-show" : ""}</p>
      {booking.dispute_reason && <p className="mt-1 text-sm text-rose-700">“{booking.dispute_reason}”</p>}
      {booking.payment_status === "disputed" ? (
        <>
          <label className="mt-3 block text-sm">Reason for your decision (the guest sees it)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm" />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => run("release")} className={`${button} bg-neutral-900 text-white`}>Pay the host</button>
            <button type="button" disabled={busy} onClick={() => run("refund")} className={`${button} border border-rose-300 text-rose-700`}>Refund the guest</button>
          </div>
        </>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {booking.payment_provider === "paymongo" && <button type="button" disabled={busy} onClick={() => run("send_refund")} className={`${button} bg-neutral-900 text-white`}>Send refund with PayMongo</button>}
          <button type="button" disabled={busy} onClick={() => run("refund_sent")} className={`${button} border border-neutral-300`}>Refund was sent by hand</button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p>}
    </li>
  );
}

const REASON: Record<PendingRefund["reason"], string> = {
  late: "Paid after the booking had run out or was cancelled",
  duplicate: "Paid twice",
  wrong_amount: "Wrong amount",
  booking: "Refund of a booking",
};

/** Money that came in but could not pay for a booking, and that the site could not send back by itself. */
function Refund({ item, onChanged }: { item: PendingRefund; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(action: "send_refund" | "refund_sent") {
    if (!window.confirm(CONFIRM[action])) return;
    setBusy(true);
    const res = await ask("/api/admin/cases", { method: "POST", json: { payment: item.payment_reference, action } });
    setError(res.ok ? null : res.error);
    await onChanged();
    setBusy(false);
  }
  const button = "rounded-full px-4 py-2 text-sm font-medium disabled:opacity-50";
  return (
    <li className="rounded-3xl border border-amber-300 bg-white p-5">
      <p className="text-lg font-semibold">{item.guest_name} · {formatPhp(item.amount_centavos / 100)} to send back</p>
      <p className="text-sm text-neutral-600">{REASON[item.reason]} · Ref {item.booking_id.slice(0, 8).toUpperCase()} · {item.payment_reference}</p>
      <p className="text-sm text-neutral-600">{item.guest_email} · {item.guest_phone}</p>
      {(error ?? item.error) && <p role="alert" className="mt-2 text-sm text-rose-600">{error ?? `Not sent yet: ${item.error}`}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => run("send_refund")} className={`${button} bg-neutral-900 text-white`}>Send refund with PayMongo</button>
        <button type="button" disabled={busy} onClick={() => run("refund_sent")} className={`${button} border border-neutral-300`}>Refund was sent by hand</button>
      </div>
    </li>
  );
}

export function AdminCases() {
  const [refunds, setRefunds] = useState<PendingRefund[]>([]);
  const [cases, setCases] = useState<AdminCase[] | null>(null);
  const [problem, setProblem] = useState<{ status: number; message: string } | null>(null);

  const load = useCallback(async () => {
    const res = await ask<{ cases: AdminCase[]; refunds: PendingRefund[] }>("/api/admin/cases");
    setProblem(res.ok ? null : { status: res.status, message: res.error });
    setCases(res.ok ? res.data.cases : []);
    setRefunds(res.ok ? res.data.refunds.filter((r) => r.reason !== "booking") : []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (cases === null) return <div className="h-48 animate-pulse rounded-3xl bg-neutral-200" />;
  if (problem) {
    return (
      <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-700">
        {problem.message} {problem.status === 401 && <Link className="underline" href="/login?next=/admin">Sign in</Link>}
        {problem.status !== 401 && <button type="button" onClick={load} className="font-medium underline">Try again</button>}
      </p>
    );
  }
  if (cases.length + refunds.length === 0) return <p className="text-neutral-600">Nothing to decide.</p>;
  return (
    <ul className="space-y-4">
      {refunds.map((r) => <Refund key={r.payment_reference} item={r} onChanged={load} />)}
      {cases.map((c) => <Case key={c.booking.id} item={c} onChanged={load} />)}
    </ul>
  );
}
