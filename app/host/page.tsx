import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SiteFooter } from "@/components/ui/SiteFooter";
import { AccountBar } from "@/components/auth/AccountBar";
import { HostDashboard } from "@/components/host/HostDashboard";

export const metadata: Metadata = { title: "Host dashboard — Manila3D Stays" };

export default function HostPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <Link href="/" className="text-sm font-medium text-neutral-600 hover:text-neutral-900">← Back to map</Link>
      <h1 className="mt-3 mb-1 text-3xl font-semibold tracking-tight">Host dashboard</h1>
      <p className="mb-6 text-sm text-neutral-600">Manage units, block dates and keep Airbnb in sync both ways.</p>
      <AccountBar next="/host" />
      <Suspense fallback={null}>
        <HostDashboard />
      </Suspense>
      <SiteFooter />
    </main>
  );
}
