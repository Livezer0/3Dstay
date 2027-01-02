import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env, isSupabaseConfigured, serviceRoleKey } from "@/lib/env";

/** Cookie-bound client: acts as the signed-in user (RLS applies). */
export async function getServerSupabase(): Promise<SupabaseClient> {
  if (!isSupabaseConfigured() || !env.supabaseUrl || !env.supabaseAnonKey) {
    throw new Error("Supabase is not configured");
  }
  const cookieStore = await cookies();
  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies are read-only there. Safe to ignore.
        }
      },
    },
  });
}

/**
 * Client without the visitor's session, for what everyone may read. Pages use this one: they can't save cookies,
 * so a session renewed while a page renders would be lost and the visitor signed out.
 */
export function getPublicSupabase(): SupabaseClient {
  if (!isSupabaseConfigured() || !env.supabaseUrl || !env.supabaseAnonKey) {
    throw new Error("Supabase is not configured");
  }
  return createClient(env.supabaseUrl, env.supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Service-role client for trusted server jobs (cron sync, payout release). Bypasses RLS. */
export function getAdminSupabase(): SupabaseClient | null {
  const key = serviceRoleKey();
  if (!isSupabaseConfigured() || !env.supabaseUrl || !key) return null;
  return createClient(env.supabaseUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function getCurrentUserId(): Promise<string | null> {
  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}
