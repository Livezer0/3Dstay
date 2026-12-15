"use client";

/** Signed-out guests keep their booking access tokens in this browser. */
const KEY = "manila3d.bookingTokens";

export function readTokens(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

export function saveToken(token: string): void {
  const tokens = readTokens();
  if (!tokens.includes(token)) localStorage.setItem(KEY, JSON.stringify([...tokens, token]));
}
