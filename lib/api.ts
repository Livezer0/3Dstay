import "server-only";
import { RepoError, type RepoErrorCode } from "@/lib/repo";
import { cronSecret } from "@/lib/env";

const STATUS: Record<RepoErrorCode, number> = {
  not_found: 404,
  not_bookable: 422,
  invalid_dates: 422,
  invalid_guest: 422,
  dates_unavailable: 409,
  too_many_guests: 422,
  invalid_transition: 409,
  forbidden: 403,
  unauthenticated: 401,
  storage_failed: 502,
  rate_limited: 429,
  payments_unavailable: 503,
  db_error: 500,
};

export function jsonError(message: string, status: number, extra?: Record<string, unknown>): Response {
  return Response.json({ error: message, ...extra }, { status });
}

export function handleError(err: unknown): Response {
  if (err instanceof RepoError) return jsonError(err.message, STATUS[err.code], { code: err.code });
  console.error(err);
  return jsonError("Something went wrong", 500);
}

/** Cron endpoints: if CRON_SECRET is set, require `Authorization: Bearer <secret>`. */
export function isAuthorizedCron(request: Request): boolean {
  const secret = cronSecret();
  if (!secret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

export function str(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

export function int(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
