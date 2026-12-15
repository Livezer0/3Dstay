"use client";

import { useState, type FormEvent } from "react";
import { manilaToday } from "@/lib/dates";
import { formatPhpCompact } from "@/lib/listing";
import { formatPhp } from "@/lib/pricing";
import type { Tower, Unit } from "@/lib/types";
import { UnitFacts, UnitGallery } from "./UnitShowcase";

type Fields = Partial<Record<"name" | "email" | "phone" | "preferredViewingDate", string>>;

/** Long-term rentals and units for sale: price facts + inquiry / viewing request. */
export function UnitInquiry({ unit, tower }: { unit: Unit; tower: Tower }) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Fields>({});
  const isSale = unit.listing_type === "sale";
  const price = isSale ? unit.sale_price_php : unit.monthly_rent_php;
  const perSqm = isSale && unit.sale_price_php && unit.floor_area_sqm ? Math.round(unit.sale_price_php / unit.floor_area_sqm) : null;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setStatus("sending");
    setError(null);
    setFields({});
    try {
      const res = await fetch("/api/inquiries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          unitId: unit.id,
          name: fd.get("name"),
          email: fd.get("email"),
          phone: fd.get("phone"),
          message: fd.get("message"),
          preferredViewingDate: fd.get("preferredViewingDate") || null,
        }),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string; fields?: Fields };
        setError(body.error ?? "Could not send your inquiry");
        setFields(body.fields ?? {});
        setStatus("idle");
        return;
      }
      setStatus("sent");
    } catch {
      setError("Network error. Please try again.");
      setStatus("idle");
    }
  }

  const input = "mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none";
  return (
    <div>
      <UnitGallery unit={unit} tower={tower} />
      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_400px]">
        <div className="space-y-8">
          <UnitFacts unit={unit} tower={tower} />
        </div>
        <div className="h-fit space-y-4 rounded-3xl border border-neutral-200 bg-white p-5 shadow-lg lg:sticky lg:top-6">
          <div>
            <p className="text-sm text-neutral-500">{isSale ? "Selling price" : "Monthly rent"}</p>
            <p className="text-2xl font-semibold">
              {price ? (isSale ? formatPhpCompact(price) : formatPhp(price)) : "Price on request"}
              {!isSale && price ? <span className="text-base font-normal text-neutral-500"> / month</span> : null}
            </p>
            {isSale && price ? <p className="text-sm text-neutral-500">{formatPhp(price)}{perSqm ? ` · ${formatPhp(perSqm)}/sqm` : ""}</p> : null}
            {!isSale && <p className="text-sm text-neutral-500">Typical terms: 1-year lease, 2 months deposit + 1 month advance (confirm with owner).</p>}
          </div>

          {status === "sent" ? (
            <p role="status" className="rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-900">
              ✅ Inquiry sent. The owner or agent will contact you by email or mobile to arrange a viewing.
            </p>
          ) : (
            <form onSubmit={onSubmit} className="space-y-3" noValidate>
              <p className="text-sm font-semibold">{isSale ? "Ask about this unit or book a viewing" : "Request a viewing"}</p>
              <label className="block text-sm">Full name<input name="name" required autoComplete="name" className={input} />
                {fields.name && <span className="text-xs text-rose-600">{fields.name}</span>}</label>
              <label className="block text-sm">Email<input name="email" type="email" required autoComplete="email" className={input} />
                {fields.email && <span className="text-xs text-rose-600">{fields.email}</span>}</label>
              <label className="block text-sm">Mobile number<input name="phone" type="tel" required autoComplete="tel" placeholder="+63 917 123 4567" className={input} />
                {fields.phone && <span className="text-xs text-rose-600">{fields.phone}</span>}</label>
              <label className="block text-sm">Preferred viewing date (optional)<input name="preferredViewingDate" type="date" min={manilaToday()} className={input} />
                {fields.preferredViewingDate && <span className="text-xs text-rose-600">{fields.preferredViewingDate}</span>}</label>
              <label className="block text-sm">Message (optional)
                <textarea name="message" rows={3} maxLength={2000} className={input} placeholder={isSale ? "Is the price negotiable? Is parking included?" : "Move-in date, length of stay, pets…"} />
              </label>
              {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
              <button type="submit" disabled={status === "sending"} className="w-full rounded-xl bg-neutral-900 py-3 font-semibold text-white disabled:opacity-50">
                {status === "sending" ? "Sending…" : "Send inquiry"}
              </button>
              <p className="text-center text-xs text-neutral-500">Your details go only to this unit&apos;s owner or agent.</p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
