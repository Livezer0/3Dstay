"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env, isSupabaseConfigured } from "@/lib/env";

let browserClient: SupabaseClient | null = null;

/** Browser Supabase client, or null when running on mock data. */
export function getBrowserSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured() || !env.supabaseUrl || !env.supabaseAnonKey) return null;
  browserClient ??= createBrowserClient(env.supabaseUrl, env.supabaseAnonKey);
  return browserClient;
}
