"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";

/** Who is signed in, with a way out. Nothing in demo mode, where there are no accounts. */
export function AccountBar({ next, signedOut }: { next: string; signedOut?: string }) {
  /** undefined while unknown, null when signed out. */
  const [email, setEmail] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    let cancelled = false;
    void supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) setEmail(data.session ? (data.session.user.email ?? "your account") : null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function signOut() {
    await getBrowserSupabase()?.auth.signOut({ scope: "local" });
    // a full load, so nothing of this account stays on the page
    window.location.assign(next);
  }

  if (email === undefined || (email === null && !signedOut)) return null;
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-2 text-sm">
      {email === null ? (
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="font-medium underline">{signedOut}</Link>
      ) : (
        <>
          <span className="min-w-0 truncate text-neutral-600">Signed in as <strong className="font-medium text-neutral-900">{email}</strong></span>
          <button type="button" onClick={signOut} className="font-medium underline">Sign out</button>
        </>
      )}
    </div>
  );
}
