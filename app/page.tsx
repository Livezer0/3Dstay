import { Suspense } from "react";
import { Explorer } from "@/components/discovery/Explorer";
import { getDiscoveryData } from "@/lib/discovery";
import { env, isGoogleMapsConfigured, isMapboxConfigured, isSupabaseConfigured } from "@/lib/env";

export default function HomePage() {
  return (
    <Suspense fallback={<div className="h-[100dvh] animate-pulse bg-slate-900" />}>
      <Discovery />
    </Suspense>
  );
}

async function Discovery() {
  const data = await getDiscoveryData();
  return (
    <Explorer
      data={data}
      googleMapsKey={isGoogleMapsConfigured() ? (env.googleMapsKey ?? null) : null}
      mapboxToken={isMapboxConfigured() ? (env.mapboxToken ?? null) : null}
      dataMode={isSupabaseConfigured() ? "supabase" : "mock"}
    />
  );
}
