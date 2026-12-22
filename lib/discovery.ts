import "server-only";
import { connection } from "next/server";
import { getRepo } from "@/lib/repo";
import type { DiscoveryData } from "@/lib/types";

/** Towers + units + date-only availability, fetched at request time. */
export async function getDiscoveryData(): Promise<DiscoveryData> {
  await connection();
  const repo = getRepo();
  const [towers, units, blocks] = await Promise.all([repo.listTowers(), repo.listUnits(), repo.listBlocks()]);
  return {
    towers,
    listings: units.map((unit) => ({
      // this goes to every visitor: the host's private calendar address stays here
      unit: { ...unit, airbnb_ical_url: null, sync_error: null },
      blocked: blocks
        .filter((b) => b.unit_id === unit.id)
        .map((b) => ({ start: b.start_date, end: b.end_date }))
        .sort((a, b) => a.start.localeCompare(b.start)),
    })),
  };
}
