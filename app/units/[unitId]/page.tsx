import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { SiteFooter } from "@/components/ui/SiteFooter";
import { UnitBooking } from "@/components/booking/UnitBooking";
import { UnitInquiry } from "@/components/unit/UnitInquiry";
import { isIsoDate, manilaToday, nightsBetween } from "@/lib/dates";
import { onlineBooking } from "@/lib/mode";
import { getRepo } from "@/lib/repo";

export const metadata: Metadata = { title: "Unit details — Manila3D Stays" };

export default function UnitPage(props: PageProps<"/units/[unitId]">) {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 md:py-10">
      <Link href="/" className="text-sm font-medium text-neutral-600 hover:text-neutral-900">← Back to map</Link>
      <Suspense fallback={<div className="mt-6 h-96 animate-pulse rounded-3xl bg-neutral-200" />}>
        <UnitLoader {...props} />
      </Suspense>
      <SiteFooter />
    </main>
  );
}

async function UnitLoader({ params, searchParams }: PageProps<"/units/[unitId]">) {
  await connection();
  const { unitId } = await params;
  const sp = await searchParams;
  const repo = getRepo();
  const unit = await repo.getUnit(decodeURIComponent(unitId));
  if (!unit) notFound();
  const [tower, blocks] = await Promise.all([repo.getTower(unit.tower_id), repo.listBlocks([unit.id])]);
  if (!tower) notFound();
  if (unit.listing_type !== "stay" || unit.nightly_rate_php === null) {
    return <UnitInquiry unit={unit} tower={tower} />;
  }

  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const checkIn = one(sp.checkIn);
  const checkOut = one(sp.checkOut);
  // an old link may hold dates that are over, or a stay longer than can be booked: start with an empty calendar
  const usable = isIsoDate(checkIn) && isIsoDate(checkOut) && checkIn >= manilaToday() && checkOut > checkIn && nightsBetween(checkIn, checkOut) <= 30;
  const guests = Number(one(sp.guests));

  return (
    <UnitBooking
      online={onlineBooking()}
      unit={unit}
      nightlyRate={unit.nightly_rate_php}
      tower={tower}
      blocked={blocks.map((b) => ({ start: b.start_date, end: b.end_date }))}
      initialCheckIn={usable ? checkIn : null}
      initialCheckOut={usable ? checkOut : null}
      initialGuests={Number.isInteger(guests) && guests > 0 ? Math.min(guests, unit.max_guests) : 1}
    />
  );
}
