"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatDate } from "@/lib/dates";
import { STATUS_LABELS } from "@/lib/payout";
import { formatPhp } from "@/lib/pricing";
import type { AdminCase } from "@/lib/types";

type Action = "release" | "refund" | "refund_sent";

const CONFIRM: Record<Action, string> = {
  release: "Pay the host? This can't be undone.",
  refund: "Refund the guest in full? This can't be undone.",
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
    const res = await fetch("/api/admin/cases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bookingId: booking.id, action, note }) });
    if (!res.ok) setError(((await res.json()) as { error?: string }).error ?? "Failed");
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
        <button type="button" disabled={busy} onClick={() => run("refund_sent")} className={`${button} mt-3 bg-neutral-900 text-white`}>Refund was sent</button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p>}
    </li>
  );
}

export function AdminCases() {
  const [cases, setCases] = useState<AdminCase[] | null>(null);
  const [problem, setProblem] = useState<{ status: number; message: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/cases", { cache: "no-store" });
    const body = (await res.json()) as { cases?: AdminCase[]; error?: string };
    setProblem(res.ok ? null : { status: res.status, message: body.error ?? "Could not load" });
    setCases(body.cases ?? []);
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
      </p>
    );
  }
  if (cases.length === 0) return <p className="text-neutral-600">Nothing to decide.</p>;
  return <ul className="space-y-4">{cases.map((c) => <Case key={c.booking.id} item={c} onChanged={load} />)}</ul>;
}
