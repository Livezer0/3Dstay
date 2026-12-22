import type { NextRequest } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

/** Redirects by path only: behind a proxy (GitHub Codespaces) the server does not know its public address. */
function goTo(path: string): Response {
  return new Response(null, { status: 307, headers: { Location: path } });
}

/** Supabase magic-link callback: exchange the code for a session cookie. */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = url.searchParams.get("next") ?? "/host";
  const safeNext = /^\/(?![/\\])/.test(next) ? next : "/host";
  const code = url.searchParams.get("code");
  if (isSupabaseConfigured() && code) {
    const supabase = await getServerSupabase();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return goTo(`/login?next=${encodeURIComponent(safeNext)}&error=${encodeURIComponent(error.message)}`);
  }
  // an expired link comes back with the reason instead of a code
  const problem = url.searchParams.get("error_description");
  if (isSupabaseConfigured() && !code) return goTo(`/login?next=${encodeURIComponent(safeNext)}&error=${encodeURIComponent(problem ?? "That sign-in link did not work. Ask for a new one.")}`);
  return goTo(safeNext);
}
