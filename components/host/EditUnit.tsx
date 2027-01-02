"use client";

import { useState, type FormEvent } from "react";
import { ask } from "@/lib/request";
import type { Unit } from "@/lib/types";

const input = "mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";

/** Door number box, the same when adding and when editing. */
export function UnitNumberField({ value }: { value?: string | null }) {
  return (
    <label className="text-sm">Unit number, optional
      <input name="unitNumber" maxLength={20} defaultValue={value ?? ""} placeholder="2012" className={input} />
      <span className="mt-1 block text-xs text-neutral-500">For the guest pass. Only you and guests who paid see it.</span>
    </label>
  );
}

/** Lets a host change their own unit. The price of bookings that are already made stays as it was. */
export function EditUnit({ unit, onChanged }: { unit: Unit; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="mt-3 rounded-full border border-neutral-300 px-4 py-1.5 text-sm font-medium hover:bg-neutral-100">Edit unit</button>;
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const changes = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    setSaving(true);
    setError(null);
    const res = await ask("/api/host/units", { method: "PATCH", json: { unitId: unit.id, ...changes } });
    if (!res.ok) {
      setSaving(false);
      return setError(res.error);
    }
    await onChanged();
    setSaving(false);
    setOpen(false);
  }

  return (
    <form onSubmit={save} className="mt-4 grid gap-3 rounded-2xl bg-neutral-50 p-4 sm:grid-cols-2" aria-label={`Edit ${unit.title}`}>
      <label className="text-sm sm:col-span-2">Listing title<input name="title" required maxLength={120} defaultValue={unit.title} className={input} /></label>
      {unit.listing_type === "stay" && (
        <>
          <label className="text-sm">Nightly rate (₱)<input name="nightlyRatePhp" type="number" required min={500} max={200000} defaultValue={unit.nightly_rate_php ?? ""} className={input} /></label>
          <label className="text-sm">Cleaning fee (₱)<input name="cleaningFeePhp" type="number" required min={0} max={20000} defaultValue={unit.cleaning_fee_php} className={input} /></label>
        </>
      )}
      {unit.listing_type === "rent" && <label className="text-sm">Monthly rent (₱)<input name="monthlyRentPhp" type="number" required min={5000} max={2000000} defaultValue={unit.monthly_rent_php ?? ""} className={input} /></label>}
      {unit.listing_type === "sale" && <label className="text-sm">Selling price (₱)<input name="salePricePhp" type="number" required min={500000} max={2000000000} defaultValue={unit.sale_price_php ?? ""} className={input} /></label>}
      <label className="text-sm">Max guests<input name="maxGuests" type="number" required min={1} max={20} defaultValue={unit.max_guests} className={input} /></label>
      <label className="text-sm">Bedrooms (0 = studio)<input name="bedrooms" type="number" required min={0} max={10} defaultValue={unit.bedrooms} className={input} /></label>
      <UnitNumberField value={unit.unit_number} />
      {unit.listing_type === "stay" && <p className="text-xs text-neutral-500 sm:col-span-2">Bookings that are already made keep their price.</p>}
      {error && <p role="alert" className="text-sm text-rose-600 sm:col-span-2">{error}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={saving} className="rounded-full bg-neutral-900 px-5 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
        <button type="button" onClick={() => { setOpen(false); setError(null); }} className="rounded-full border border-neutral-300 px-5 py-2 text-sm font-medium">Cancel</button>
      </div>
    </form>
  );
}
