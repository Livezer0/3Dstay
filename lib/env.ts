/** Environment helpers. Placeholder values from .env.local.example count as "not configured". */

function isReal(value: string | undefined): value is string {
  return Boolean(value && !/your-|pk\.your|placeholder|example/i.test(value));
}

/**
 * Supabase clients need the bare project URL (https://<ref>.supabase.co). People often paste
 * it with "/rest/v1/" or a trailing slash, which makes Supabase answer
 * "Invalid path specified in request URL". Keep only the origin.
 */
function normalizeSupabaseUrl(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return raw.trim();
  }
}

/** The dashboard address (supabase.com/dashboard/project/...) is not an API URL. */
export function supabaseUrlProblem(url: string | undefined = env.supabaseUrl): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    if (host === "supabase.com" || host.endsWith(".supabase.com")) {
      return "NEXT_PUBLIC_SUPABASE_URL is the dashboard address. Use the Project URL from Project Settings → API (https://<ref>.supabase.co).";
    }
  } catch {
    return "NEXT_PUBLIC_SUPABASE_URL is not a valid URL.";
  }
  return null;
}

export const env = {
  mapboxToken: process.env.NEXT_PUBLIC_MAPBOX_TOKEN,
  googleMapsKey: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY,
  supabaseUrl: normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000",
};

export function isGoogleMapsConfigured(): boolean {
  return isReal(env.googleMapsKey) && env.googleMapsKey.startsWith("AIza");
}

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

/** Server-only. PayMongo's secret key; a live one (real money) works only once PAYMONGO_ALLOW_LIVE=true is set too. */
export function paymongoKey(): string | null {
  const key = process.env.PAYMONGO_SECRET_KEY?.trim();
  if (!isReal(key)) return null;
  return key.startsWith("sk_test_") || (key.startsWith("sk_live_") && process.env.PAYMONGO_ALLOW_LIVE === "true") ? key : null;
}

/** Server-only. The secret PayMongo signs its messages with (whsk_...). */
export function paymongoWebhookSecret(): string | null {
  const key = process.env.PAYMONGO_WEBHOOK_SECRET?.trim();
  return isReal(key) ? key : null;
}

export function cronSecret(): string | null {
  return process.env.CRON_SECRET || null;
}

/**
 * Server-only. Whether to say on the home page that the listings are demo data: only when whoever runs the
 * site has asked for it (SHOW_DEMO_NOTICE=1), never to visitors by default. The demo listings show either way.
 */
export function isDemoNoticeOn(): boolean {
  return process.env.SHOW_DEMO_NOTICE === "1" && !isSupabaseConfigured();
}
