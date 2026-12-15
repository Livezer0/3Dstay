import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { TripsDashboard } from "@/components/trips/TripsDashboard";

export const metadata: Metadata = { title: "Your trips — Manila3D Stays" };

export default function TripsPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/" className="text-sm font-medium text-neutral-600 hover:text-neutral-900">← Back to map</Link>
      <h1 className="mt-3 mb-1 text-3xl font-semibold tracking-tight">Your trips</h1>
      <p className="mb-6 text-sm text-neutral-600">Bookings made on this device. Payment is held in escrow until 24 hours after check-in.</p>
      <Suspense fallback={<div className="h-48 animate-pulse rounded-3xl bg-neutral-200" />}>
        <TripsDashboard />
      </Suspense>
    </main>
  );
}
