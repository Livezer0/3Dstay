/** Environment helpers. Placeholder values from .env.local.example count as "not configured". */

function isReal(value: string | undefined): value is string {
  return Boolean(value && !/your-|pk\.your|placeholder|example/i.test(value));
}

export const env = {
  mapboxToken: process.env.NEXT_PUBLIC_MAPBOX_TOKEN,
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000",
};

export function isMapboxConfigured(): boolean {
  return isReal(env.mapboxToken) && env.mapboxToken.startsWith("pk.");
}

export function isSupabaseConfigured(): boolean {
  return isReal(env.supabaseUrl) && isReal(env.supabaseAnonKey) && /^https?:\/\//.test(env.supabaseUrl);
}

/** Server-only. */
export function serviceRoleKey(): string | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return isReal(key) ? key : null;
}

export function cronSecret(): string | null {
  return process.env.CRON_SECRET || null;
}
