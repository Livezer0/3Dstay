"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BuildingSearch, loadBuildings, type BuildingChoice } from "@/components/ui/BuildingSearch";
import { useGroundHeight } from "@/components/ui/useGroundHeight";
import { floorsOf, towerIdFor } from "@/lib/buildings";
import { addDays, formatDate, manilaToday } from "@/lib/dates";
import { formatPhp } from "@/lib/pricing";
import { AMENITIES, LISTING_BADGE, LISTING_COLOR, LISTING_LABEL, MAX_PHOTOS, unitPriceLabel } from "@/lib/listing";
import { onlineBooking } from "@/lib/mode";
import { ask } from "@/lib/request";
import { EditUnit, UnitNumberField } from "./EditUnit";
import { UnitPhotos, uploadPhotos } from "./UnitPhotos";
import { allowedActions, STATUS_LABELS } from "@/lib/payout";
import { LISTING_TYPES, type BlockedDate, type HostBooking, type Inquiry, type ListingType, type Tower, type Unit } from "@/lib/types";

interface HostData {
  mode: "mock" | "supabase";
  towers: Tower[];
  units: Unit[];
  blocks: BlockedDate[];
  inquiries: Inquiry[];
  bookings: HostBooking[];
}

type LoadState = { kind: "loading" } | { kind: "signed_out" } | { kind: "error"; message: string } | { kind: "ready"; data: HostData };

const VIEW_OPTIONS = [
  "W · Manila Bay sunset",
  "E · Makati CBD skyline",
  "SE · BGC skyline",
  "E · Ortigas Center skyline",
  "N · Rockwell & Pasig River",
  "NE · Laguna de Bay sunrise",
  "S · Amenity deck & gardens",
  "Interior / courtyard",
];

export function syncLabel(unit: Unit, now: number): { text: string; tone: "ok" | "error" | "idle" } {
  if (unit.sync_status === "error") return { text: "Sync error", tone: "error" };
  if (!unit.last_synced_at) return { text: unit.airbnb_ical_url ? "Not synced yet" : "No Airbnb feed", tone: "idle" };
  const mins = Math.floor((now - new Date(unit.last_synced_at).getTime()) / 60_000);
  if (mins < 2) return { text: "Synced just now", tone: "ok" };
  if (mins < 60) return { text: `Synced ${mins} min ago`, tone: "ok" };
  const hours = Math.floor(mins / 60);
  return { text: hours < 24 ? `Synced ${hours}h ago` : `Synced ${Math.floor(hours / 24)}d ago`, tone: "ok" };
}

export function HostDashboard() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  // Set on load (not during prerender) so the page shell stays static.
  const [now, setNow] = useState(0);

  /** Why the newest reload failed, while the page still shows what it had. */
  const [stale, setStale] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await ask<HostData>("/api/host/units");
    if (res.status === 401) return setState({ kind: "signed_out" });
    if (!res.ok) {
      setStale(res.error);
      return setState((s) => (s.kind === "ready" ? s : { kind: "error", message: res.error }));
    }
    setStale(null);
    setState({ kind: "ready", data: res.data });
    setNow(Date.now());
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [load]);

  if (state.kind === "loading") return <div className="h-64 animate-pulse rounded-3xl bg-neutral-200" />;
  if (state.kind === "signed_out") {
    return (
      <div className="rounded-3xl border border-neutral-200 bg-white p-8 text-center">
        <p className="text-neutral-700">Sign in to manage your units.</p>
        <Link href="/login?next=/host" className="mt-4 inline-block rounded-full bg-neutral-900 px-5 py-2 font-medium text-white">Sign in</Link>
      </div>
    );
  }
  if (state.kind === "error") return <RetryNote message={state.message} onRetry={load} />;

  const { data } = state;
  return (
    <div className="space-y-10">
      {stale && <RetryNote message={`This page may be out of date. ${stale}`} onRetry={load} />}
      {data.mode === "mock" && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Demo mode: you&apos;re signed in as the demo host and changes live in server memory until restart. Units with a demo Airbnb feed can be synced offline.
        </p>
      )}
      <section>
        <h2 className="mb-4 text-xl font-semibold">Your units ({data.units.length})</h2>
        {data.units.length === 0 ? (
          <p className="text-neutral-600">No units yet. Add your first one below.</p>
        ) : (
          <ul className="space-y-4">
            {data.units.map((u) => (
              <UnitRow
                key={u.id}
                unit={u}
                tower={data.towers.find((t) => t.id === u.tower_id)}
                blocks={data.blocks.filter((b) => b.unit_id === u.id)}
                inquiries={data.inquiries.filter((q) => q.unit_id === u.id)}
                bookings={data.bookings.filter((b) => b.unit_id === u.id)}
                now={now}
                onChanged={load}
              />
            ))}
          </ul>
        )}
      </section>
      <AddUnitForm towers={data.towers} onCreated={load} />
    </div>
  );
}

function RetryNote({ message, onRetry }: { message: string; onRetry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-rose-50 p-4 text-rose-700">
      <span>{message}</span>
      <button type="button" disabled={busy} onClick={async () => { setBusy(true); await onRetry(); setBusy(false); }} className="rounded-full bg-rose-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50">{busy ? "Trying…" : "Try again"}</button>
    </div>
  );
}

const SOURCE_STYLE: Record<BlockedDate["source"], { label: string; cls: string }> = {
  native: { label: "Manila3D booking", cls: "bg-emerald-100 text-emerald-900" },
  manual: { label: "Manual block", cls: "bg-neutral-200 text-neutral-800" },
  airbnb_ical: { label: "Airbnb (imported)", cls: "bg-rose-100 text-rose-900" },
};

function UnitRow({ unit, tower, blocks, inquiries, bookings, now, onChanged }: { unit: Unit; tower?: Tower; blocks: BlockedDate[]; inquiries: Inquiry[]; bookings: HostBooking[]; now: number; onChanged: () => Promise<void> }) {
  if (unit.listing_type !== "stay") return <InquiryUnitRow unit={unit} tower={tower} inquiries={inquiries} onChanged={onChanged} />;
  return <StayUnitRow unit={unit} tower={tower} blocks={blocks} inquiries={inquiries} bookings={bookings} now={now} onChanged={onChanged} />;
}

function InquiryList({ inquiries }: { inquiries: Inquiry[] }) {
  return (
    <ul className="mt-4 divide-y divide-neutral-100 rounded-2xl bg-neutral-50 px-4">
      {inquiries.map((q) => (
        <li key={q.id} className="py-3 text-sm">
          <p className="font-medium">{q.name} · <a className="underline" href={`mailto:${q.email}`}>{q.email}</a> · <a className="underline" href={`tel:${q.phone.replace(/\s/g, "")}`}>{q.phone}</a></p>
          {q.check_in && q.check_out && <p className="text-neutral-600">{formatDate(q.check_in)} → {formatDate(q.check_out)} · {q.guests} guest{q.guests === 1 ? "" : "s"}</p>}
          {q.preferred_viewing_date && <p className="text-neutral-600">Viewing: {formatDate(q.preferred_viewing_date, { weekday: "short", month: "short", day: "numeric" })}</p>}
          {q.message && <p className="mt-1 text-neutral-700">“{q.message}”</p>}
          <p className="text-xs text-neutral-400">{new Date(q.created_at).toLocaleString("en-PH")}</p>
        </li>
      ))}
    </ul>
  );
}

function InquiryUnitRow({ unit, tower, inquiries, onChanged }: { unit: Unit; tower?: Tower; inquiries: Inquiry[]; onChanged: () => Promise<void> }) {
  return (
    <li className="rounded-3xl border border-neutral-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${LISTING_BADGE[unit.listing_type]}`}>{LISTING_LABEL[unit.listing_type]}</span>
          <Link href={`/units/${encodeURIComponent(unit.id)}`} className="mt-1 block text-lg font-semibold hover:underline">{unit.title}</Link>
          <p className="text-sm text-neutral-600">{tower?.name ?? unit.tower_id} · Floor {unit.floor_number} · {unitPriceLabel(unit)}{unit.floor_area_sqm ? ` · ${unit.floor_area_sqm} sqm` : ""}</p>
        </div>
        <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-700">{inquiries.length} inquir{inquiries.length === 1 ? "y" : "ies"}</span>
      </div>
      {inquiries.length > 0 ? (
        <InquiryList inquiries={inquiries} />
      ) : (
        <p className="mt-3 text-sm text-neutral-500">No inquiries yet.</p>
      )}
      <EditUnit unit={unit} onChanged={onChanged} />
      <UnitPhotos unit={unit} onChanged={onChanged} />
    </li>
  );
}

/** Who booked this unit. Only its own host gets these from the server. */
function UnitBookings({ bookings, now, onChanged }: { bookings: HostBooking[]; now: number; onChanged: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const shown = bookings.filter((b) => b.payment_status !== "expired" && b.payment_status !== "cancelled").sort((a, b) => b.check_in.localeCompare(a.check_in));

  async function noShow(b: HostBooking) {
    if (!window.confirm(`Report that ${b.guest_name} never came? They have 24 hours to object before you are paid.`)) return;
    setError(null);
    const res = await ask("/api/host/bookings", { method: "POST", json: { bookingId: b.id, action: "no_show" } });
    if (!res.ok) setError(res.error);
    await onChanged();
  }

  return (
    <div className="mt-4">
      <p className="mb-2 text-sm font-semibold">Guests ({shown.length})</p>
      {shown.length === 0 ? (
        <p className="text-sm text-neutral-500">No bookings yet.</p>
      ) : (
        <ul className="divide-y divide-neutral-100 rounded-2xl bg-neutral-50 px-4">
          {shown.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div>
                <p className="font-medium">{b.guest_name} · {b.guests} guest{b.guests > 1 ? "s" : ""}</p>
                <p className="text-neutral-600">{formatDate(b.check_in)} → {formatDate(b.check_out)} · {formatPhp(b.total_php)} · {STATUS_LABELS[b.payment_status]}</p>
              </div>
              {now > 0 && allowedActions(b).includes("no_show") && manilaToday() > b.check_in && (
                <button type="button" onClick={() => noShow(b)} className="rounded-full border border-neutral-300 px-3 py-1 text-xs font-medium hover:bg-neutral-100">Guest never came</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p>}
    </div>
  );
}

function StayUnitRow({ unit, tower, blocks, inquiries, bookings, now, onChanged }: { unit: Unit; tower?: Tower; blocks: BlockedDate[]; inquiries: Inquiry[]; bookings: HostBooking[]; now: number; onChanged: () => Promise<void> }) {
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [exportUrl, setExportUrl] = useState(`/api/ical/export/${encodeURIComponent(unit.id)}.ics`);
  const today = manilaToday();
  const [blockStart, setBlockStart] = useState(addDays(today, 1));
  const [blockEnd, setBlockEnd] = useState(addDays(today, 2));
  const badge = syncLabel(unit, now);
  const upcoming = blocks.filter((b) => b.end_date > today).sort((a, b) => a.start_date.localeCompare(b.start_date));

  useEffect(() => {
    const base = process.env.NEXT_PUBLIC_SITE_URL && !/localhost/.test(process.env.NEXT_PUBLIC_SITE_URL) ? process.env.NEXT_PUBLIC_SITE_URL : window.location.origin;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setExportUrl(`${base.replace(/\/$/, "")}/api/ical/export/${encodeURIComponent(unit.id)}.ics`);
  }, [unit.id]);

  async function sync() {
    setSyncing(true);
    setMessage(null);
    const res = await ask<{ summary: { added: number; updated: number; removed: number; conflicts: string[] } }>("/api/ical/sync", { method: "POST", json: { unitId: unit.id } });
    if (res.ok) {
      const s = res.data.summary;
      setMessage(`+${s.added} new, ${s.updated} changed, ${s.removed} removed${s.conflicts.length ? ` · ⚠️ ${s.conflicts.length} overlap a Manila3D booking` : ""}`);
    } else {
      setMessage(res.error);
    }
    await onChanged();
    setSyncing(false);
  }

  // The box is empty while a date is cleared or half typed
  const dayAfter = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? addDays(d, 1) : null);
  function pickStart(start: string) {
    setBlockStart(start);
    const next = dayAfter(start);
    if (next && blockEnd <= start) setBlockEnd(next);
  }

  async function addBlock(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const res = await ask("/api/host/blocks", { method: "POST", json: { unitId: unit.id, start: blockStart, end: blockEnd, note: "Blocked by host" } });
    if (!res.ok) setMessage(res.error);
    await onChanged();
  }

  async function removeBlock(id: string) {
    const res = await ask(`/api/host/blocks?unitId=${encodeURIComponent(unit.id)}&blockId=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) setMessage(res.error);
    await onChanged();
  }

  async function copy() {
    await navigator.clipboard.writeText(exportUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <li className="rounded-3xl border border-neutral-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/units/${encodeURIComponent(unit.id)}`} className="text-lg font-semibold hover:underline">{unit.title}</Link>
          <p className="text-sm text-neutral-600">{tower?.name ?? unit.tower_id} · Floor {unit.floor_number} · {unitPriceLabel(unit)} + {formatPhp(unit.cleaning_fee_php)} cleaning</p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${badge.tone === "ok" ? "bg-emerald-100 text-emerald-900" : badge.tone === "error" ? "bg-rose-100 text-rose-900" : "bg-neutral-100 text-neutral-700"}`}
          title={unit.sync_error ?? undefined}
        >
          {badge.tone === "ok" ? "● " : badge.tone === "error" ? "⚠ " : ""}{badge.text}
        </span>
      </div>
      {unit.sync_status === "error" && unit.sync_error && <p className="mt-1 text-xs text-rose-700">{unit.sync_error}</p>}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="space-y-2 rounded-2xl bg-neutral-50 p-4">
          <p className="text-sm font-semibold">Import from Airbnb</p>
          <p className="truncate text-xs text-neutral-600" title={unit.airbnb_ical_url ?? undefined}>{unit.airbnb_ical_url ?? "No Airbnb .ics URL saved for this unit"}</p>
          <button type="button" onClick={sync} disabled={syncing || !unit.airbnb_ical_url} className="rounded-full bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40">
            {syncing ? "Syncing…" : "Sync now"}
          </button>
        </div>
        <div className="space-y-2 rounded-2xl bg-neutral-50 p-4">
          <p className="text-sm font-semibold">Export to Airbnb</p>
          <div className="flex gap-2">
            <input readOnly value={exportUrl} className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-2 py-1 font-mono text-xs" aria-label="Export calendar URL" onFocus={(e) => e.currentTarget.select()} />
            <button type="button" onClick={copy} className="shrink-0 rounded-full bg-rose-500 px-3 py-1 text-sm font-medium text-white">{copied ? "Copied ✓" : "Copy"}</button>
          </div>
          <ol className="list-decimal space-y-0.5 pl-5 text-xs text-neutral-700">
            <li>In Airbnb, open <strong>Listings → Calendar → Availability → Connect calendars</strong>.</li>
            <li>Choose <strong>Connect another website</strong> and paste the URL above.</li>
            <li>Name it “Manila3D Stays” and save. Airbnb refreshes it every few hours.</li>
          </ol>
          <p className="text-[11px] text-neutral-500">Contains only Manila3D bookings and your manual blocks, never your imported Airbnb dates.</p>
        </div>
      </div>

      {(!onlineBooking() || inquiries.length > 0) && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold">Inquiries ({inquiries.length})</p>
          {inquiries.length > 0 ? <InquiryList inquiries={inquiries} /> : <p className="text-sm text-neutral-500">No inquiries yet.</p>}
          {inquiries.length > 0 && !onlineBooking() && <p className="mt-2 text-xs text-neutral-500">Reply by email or phone. Once you agree on a stay, block its dates below so nobody else asks for them.</p>}
        </div>
      )}
      {(onlineBooking() || bookings.length > 0) && <UnitBookings bookings={bookings} now={now} onChanged={onChanged} />}

      <div className="mt-4">
        <p className="mb-2 text-sm font-semibold">Upcoming blocked dates</p>
        {upcoming.length === 0 ? (
          <p className="text-sm text-neutral-500">Nothing blocked.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {upcoming.map((b) => (
              <li key={b.id} className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${SOURCE_STYLE[b.source].cls}`}>
                {formatDate(b.start_date)} → {formatDate(b.end_date)} · {SOURCE_STYLE[b.source].label}
                {b.source === "manual" && (
                  <button type="button" onClick={() => removeBlock(b.id)} className="ml-1 rounded-full px-1 hover:bg-black/10" aria-label={`Unblock ${b.start_date} to ${b.end_date}`}>✕</button>
                )}
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={addBlock} className="mt-3 flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col text-xs text-neutral-600">From
            <input type="date" required min={today} max="2100-12-31" value={blockStart} onChange={(e) => pickStart(e.target.value)} className="rounded-lg border border-neutral-300 px-2 py-1 text-sm" />
          </label>
          <label className="flex flex-col text-xs text-neutral-600">Until (checkout morning)
            <input type="date" required min={dayAfter(blockStart) ?? today} max="2100-12-31" value={blockEnd} onChange={(e) => setBlockEnd(e.target.value)} className="rounded-lg border border-neutral-300 px-2 py-1 text-sm" />
          </label>
          <button type="submit" className="rounded-full border border-neutral-300 px-4 py-1.5 font-medium hover:bg-neutral-100">Block dates</button>
        </form>
      </div>
      {message && <p className="mt-3 text-sm text-neutral-700" role="status">{message}</p>}
      <EditUnit unit={unit} onChanged={onChanged} />
      <UnitPhotos unit={unit} onChanged={onChanged} />
    </li>
  );
}

function AddUnitForm({ towers, onCreated }: { towers: Tower[]; onCreated: () => Promise<void> }) {
  const [choice, setChoice] = useState<BuildingChoice | null>(null);
  const [listingType, setListingType] = useState<ListingType>("stay");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const tower = choice?.kind === "tower" ? choice.tower : null;
  const building = choice?.kind === "building" ? choice.building : null;
  const place = tower ?? building;
  const ground = useGroundHeight(place);
  const [floors, setFloors] = useState(""); // of a building without listings yet; the host knows better than the map
  const total = tower ? tower.total_floors : Math.max(1, Math.min(120, Number(floors) || 1));
  const pick = (c: BuildingChoice) => {
    setChoice(c);
    setError(null);
    if (c.kind === "building") setFloors(String(Math.min(120, floorsOf(c.building).floors)));
  };

  // "List a unit in this building" on the map leads here with the building's id
  const wanted = useSearchParams().get("building");
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    void loadBuildings().then((list) => {
      const b = list.find((x) => x.id === wanted);
      if (cancelled || !b) return;
      const listed = towers.find((t) => t.id === towerIdFor(b));
      setChoice(listed ? { kind: "tower", tower: listed } : { kind: "building", building: b });
      setFloors(String(Math.min(120, floorsOf(b).floors)));
      document.getElementById("add-unit")?.scrollIntoView();
    });
    return () => {
      cancelled = true;
    };
    // only when the page opens: later reloads of the towers must not undo another choice
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const get = (k: string) => String(fd.get(k) ?? "");
    setSaving(true);
    setError(null);
    const res = await ask<{ unit: Unit; syncError: string | null }>("/api/host/units", {
      method: "POST",
      json: {
        ...(tower ? { towerId: tower.id } : { buildingId: building?.id, totalFloors: floors }),
        listingType,
        title: get("title"),
        floorAreaSqm: get("floorAreaSqm"),
        monthlyRentPhp: get("monthlyRentPhp"),
        salePricePhp: get("salePricePhp"),
        floorNumber: get("floorNumber"),
        nightlyRatePhp: get("nightlyRatePhp"),
        cleaningFeePhp: get("cleaningFeePhp"),
        maxGuests: get("maxGuests"),
        bedrooms: get("bedrooms"),
        viewOrientation: get("viewOrientation"),
        airbnbIcalUrl: get("airbnbIcalUrl"),
        amenities: fd.getAll("amenities").map(String),
        unitNumber: get("unitNumber"),
      },
    });
    if (!res.ok) {
      setSaving(false);
      return setError(res.error);
    }
    const { unit, syncError } = res.data;
    const problem = await uploadPhotos(unit.id, fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0));
    setSaving(false);
    form.reset();
    setChoice(null);
    // the unit is saved either way; photos can be added again from its card
    const notes = [
      syncError && `The unit is listed, but its Airbnb calendar was not read completely, so dates booked there may still be open here: ${syncError}`,
      problem && `The unit is listed, but a photo was not added: ${problem}`,
    ].filter(Boolean);
    setError(notes.length > 0 ? notes.join(" · ") : null);
    await onCreated();
  }

  const input = "mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm";
  return (
    <section id="add-unit" className="scroll-mt-4 rounded-3xl border border-neutral-200 bg-white p-5">
      <h2 className="mb-1 text-xl font-semibold">Add a unit</h2>
      <p className="mb-4 text-sm text-neutral-600">Search for your building. Its exact place on the map is filled in for you.</p>
      <BuildingSearch towers={towers} onPick={pick} placeholder="Search your building" className="mb-4" />
      {!place && error && <p role="alert" className="mb-4 text-sm text-rose-600">{error}</p>}
      {place && (
        <form key={tower?.id ?? building?.id} onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2">
          <p className="rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-900 sm:col-span-2">
            📍 <strong>{place.name}</strong>, {place.city}
            <span className="block text-xs">
              {place.lat.toFixed(4)}, {place.lng.toFixed(4)}{ground !== null ? ` · street level about ${Math.round(ground)} m above sea level` : ""}
            </span>
          </p>
          {building && (
            <label className="text-sm sm:col-span-2">How many floors does the building have?
              <input type="number" required min={1} max={120} value={floors} onChange={(e) => setFloors(e.target.value)} className={input} />
              <span className="mt-1 block text-xs text-neutral-500">Yours is the first listing here. The number is filled in from the map: correct it if it is wrong.</span>
            </label>
          )}
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 text-sm">Listing type</legend>
            <div className="flex flex-wrap gap-2">
              {LISTING_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setListingType(t)}
                  aria-pressed={listingType === t}
                  className={`flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium ${listingType === t ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300"}`}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: LISTING_COLOR[t] }} aria-hidden />
                  {LISTING_LABEL[t]}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="text-sm sm:col-span-2">Listing title<input name="title" required maxLength={120} placeholder="1BR with sunset balcony" className={input} /></label>
          <label className="text-sm">Floor number (1–{total})<input name="floorNumber" type="number" required min={1} max={total} className={input} /></label>
          <label className="text-sm">View orientation
            <select name="viewOrientation" className={input} defaultValue={VIEW_OPTIONS[0]}>
              {VIEW_OPTIONS.map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
          {listingType === "stay" && (
            <>
              <label className="text-sm">Nightly rate (₱)<input name="nightlyRatePhp" type="number" required min={500} step={50} placeholder="3200" className={input} /></label>
              <label className="text-sm">Cleaning fee (₱)<input name="cleaningFeePhp" type="number" required min={0} step={50} placeholder="500" className={input} /></label>
            </>
          )}
          {listingType === "rent" && (
            <label className="text-sm">Monthly rent (₱)<input name="monthlyRentPhp" type="number" required min={5000} step={500} placeholder="35000" className={input} /></label>
          )}
          {listingType === "sale" && (
            <label className="text-sm">Selling price (₱)<input name="salePricePhp" type="number" required min={500000} step={10000} placeholder="9500000" className={input} /></label>
          )}
          <label className="text-sm">Floor area (sqm){listingType === "stay" ? ", optional" : ""}<input name="floorAreaSqm" type="number" min={10} max={2000} required={listingType !== "stay"} placeholder="42" className={input} /></label>
          <label className="text-sm">Max guests<input name="maxGuests" type="number" required min={1} max={20} defaultValue={2} className={input} /></label>
          <label className="text-sm">Bedrooms (0 = studio)<input name="bedrooms" type="number" required min={0} max={10} defaultValue={1} className={input} /></label>
          <UnitNumberField />
          {listingType === "stay" && (
            <label className="text-sm sm:col-span-2">Airbnb calendar export URL (.ics), optional
              <input name="airbnbIcalUrl" type="url" placeholder="https://www.airbnb.com/calendar/ical/12345.ics?s=…" className={input} />
            </label>
          )}
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 text-sm">What does it have?</legend>
            <div className="flex flex-wrap gap-2">
              {AMENITIES.map((a) => (
                <label key={a} className="flex cursor-pointer items-center gap-2 rounded-full border border-neutral-300 px-3 py-1 text-sm has-checked:border-neutral-900 has-checked:bg-neutral-900 has-checked:text-white">
                  <input type="checkbox" name="amenities" value={a} className="sr-only" />{a}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="text-sm sm:col-span-2">Photos (up to {MAX_PHOTOS})
            <input name="photos" type="file" multiple accept="image/*" className={input} />
          </label>
          {error && <p role="alert" className="text-sm text-rose-600 sm:col-span-2">{error}</p>}
          <button type="submit" disabled={saving} className="rounded-xl bg-rose-500 py-2.5 font-semibold text-white disabled:opacity-50 sm:col-span-2">{saving ? "Saving…" : "Add unit"}</button>
        </form>
      )}
    </section>
  );
}
