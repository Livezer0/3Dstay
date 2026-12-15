import type { Metadata } from "next";
import { Suspense } from "react";
import { PmoPass } from "@/components/trips/PmoPass";

export const metadata: Metadata = { title: "PMO Guest Authorization Pass — Manila3D Stays" };

export default function PassPage({ params }: PageProps<"/trips/[bookingId]/pass">) {
  return (
    <main className="mx-auto max-w-2xl px-4 py-8 print:p-0">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-neutral-200" />}>
        <PassLoader params={params} />
      </Suspense>
    </main>
  );
}

async function PassLoader({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  return <PmoPass bookingId={decodeURIComponent(bookingId)} />;
}
