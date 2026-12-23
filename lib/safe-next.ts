/**
 * Where to go after signing in: a path on this site, or /host. Browsers drop tabs and line breaks and read "\\" as "/",
 * so "/<tab>/evil.example" is another website: the address is judged after the same clean-up, never as typed.
 */
export function safeNext(raw: string | null | undefined): string {
  const fallback = "/host";
  if (!raw || !raw.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(raw)) return fallback;
  try {
    const here = "http://this-site.invalid";
    const url = new URL(raw, here);
    const path = url.pathname + url.search + url.hash;
    return url.origin === here && !path.startsWith("//") ? path : fallback;
  } catch {
    return fallback;
  }
}
