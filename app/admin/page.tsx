import type { Metadata } from "next";
import Link from "next/link";
import { AdminCases } from "@/components/admin/AdminCases";
import { AccountBar } from "@/components/auth/AccountBar";

export const metadata: Metadata = { title: "Disputes and refunds — Manila3D Stays", robots: { index: false } };

export default function AdminPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <Link href="/" className="text-sm font-medium text-neutral-600 hover:text-neutral-900">← Back to map</Link>
      <h1 className="mt-3 mb-1 text-3xl font-semibold tracking-tight">Disputes and refunds</h1>
      <p className="mb-6 text-sm text-neutral-600">Decide each dispute, and mark a refund once the money was really sent back.</p>
      <AccountBar next="/admin" />
      <AdminCases />
    </main>
  );
}
