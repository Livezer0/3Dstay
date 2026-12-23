"use client";

import { useCallback, useEffect, useState } from "react";
import { ask } from "@/lib/request";
import { readTokens } from "@/lib/guest-tokens";
import type { BookingWithUnit } from "@/lib/types";

/** demo: one click marks it paid; test: PayMongo without real money; live: real money; none: not set up. */
export type PayMode = "demo" | "test" | "live" | "none";

export function useTrips() {
  const [trips, setTrips] = useState<BookingWithUnit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pay, setPay] = useState<PayMode>("none");

  const load = useCallback(async () => {
    const tokens = readTokens(); // may be empty: a signed-in guest's bookings come with their account
    const res = await ask<{ trips: BookingWithUnit[]; pay: PayMode }>(`/api/bookings?tokens=${encodeURIComponent(tokens.join(","))}`);
    if (res.ok) {
      setTrips(res.data.trips);
      setPay(res.data.pay);
    }
    setError(res.ok ? null : res.error); // what was shown stays
  }, []);

  useEffect(() => {
    // Initial fetch from an external system (our API) on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return { trips, pay, error, reload: load };
}
