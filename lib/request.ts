/** Answers of our own API, for the browser. */
export type Answer<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string };

export const OFFLINE = "Can't reach the site. Check your internet connection and try again.";

/** Like fetch, but never throws and never waits forever: no internet comes back as an error to show (status 0). */
export async function ask<T>(url: string, init: Omit<RequestInit, "body"> & { json?: unknown; body?: BodyInit } = {}): Promise<Answer<T>> {
  const { json, ...rest } = init;
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(40_000),
      ...rest,
      ...(json === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(json) }),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      return { ok: false, status: res.status, error: `The site gave no usable answer (${res.status}). Try again.` };
    }
    if (res.ok) return { ok: true, status: res.status, data: data as T };
    const body = (data ?? {}) as { error?: string; fields?: Record<string, string> };
    const fields = body.fields ? Object.values(body.fields).join(" · ") : "";
    return { ok: false, status: res.status, error: [body.error, fields].filter(Boolean).join(": ") || `Request failed (${res.status})` };
  } catch {
    return { ok: false, status: 0, error: OFFLINE };
  }
}
