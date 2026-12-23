"use client";

import { useCallback, useEffect, useState } from "react";
import { readTokens } from "@/lib/guest-tokens";
import type { BookingWithUnit } from "@/lib/types";

export function useTrips() {
  const [trips, setTrips] = useState<BookingWithUnit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demoPay, setDemoPay] = useState(false);

  const load = useCallback(async () => {
    const tokens = readTokens(); // may be empty: a signed-in guest's bookings come with their account
    try {
      const res = await fetch(`/api/bookings?tokens=${encodeURIComponent(tokens.join(","))}`, { cache: "no-store" });
      const body = (await res.json()) as { trips?: BookingWithUnit[]; demoPay?: boolean; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not load trips");
      setTrips(body.trips ?? []);
      setDemoPay(body.demoPay === true);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load trips");
      setTrips([]);
    }
  }, []);

  useEffect(() => {
    // Initial fetch from an external system (our API) on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return { trips, demoPay, error, reload: load };
}
