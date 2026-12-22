"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";

export function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next") ?? "/host";
  const safeNext = /^\/(?![/\\])/.test(next) ? next : "/host";
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(params.get("error"));
  const supabase = getBrowserSupabase();

  if (!supabase) {
    return (
      <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
        Demo mode: sign-in isn&apos;t needed. <Link href={safeNext} className="font-medium underline">Continue</Link>
      </p>
    );
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!supabase) return;
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    setStatus("sending");
    setError(null);
    const { error: err } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}` },
    });
    if (err) {
      setError(err.message);
      setStatus("error");
    } else {
      setStatus("sent");
    }
  }

  if (status === "sent") return <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">Check your email for a sign-in link, and open it in this same browser.</p>;
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <label className="block text-sm font-medium">
        Email
        <input name="email" type="email" required autoComplete="email" className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2" />
      </label>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <button type="submit" disabled={status === "sending"} className="w-full rounded-xl bg-neutral-900 py-2.5 font-semibold text-white disabled:opacity-50">
        {status === "sending" ? "Sending…" : "Email me a sign-in link"}
      </button>
    </form>
  );
}
