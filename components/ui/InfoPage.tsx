import Link from "next/link";
import type { ReactNode } from "react";
import { operator } from "@/lib/mode";
import { SiteFooter } from "./SiteFooter";

/** Plain reading page for the contact, privacy and terms texts. */
export function InfoPage({ title, updated, children }: { title: string; updated?: string; children: ReactNode }) {
  const missing = !operator.name || !operator.address || !operator.email;
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <Link href="/" className="text-sm font-medium text-neutral-600 hover:text-neutral-900">← Back to map</Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">{title}</h1>
      {updated && <p className="mt-1 text-sm text-neutral-500">Last updated {updated}</p>}
      {missing && (
        <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Draft: the operator&apos;s name, address and email are not filled in yet, so this site is not ready for the public.
        </p>
      )}
      <div className="mt-6 space-y-3 leading-relaxed text-neutral-700 [&_a]:underline [&_h2]:pt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-neutral-900 [&_li]:ml-5 [&_li]:list-disc">
        {children}
      </div>
      <SiteFooter />
    </main>
  );
}

export function OperatorEmail() {
  return operator.email ? <a href={`mailto:${operator.email}`}>{operator.email}</a> : <strong>[contact email]</strong>;
}
