import { getCity } from "@/lib/osm";
import { getRepo } from "@/lib/repo";
import { AREAS, type Area } from "@/lib/types";

/** 3D Studio city model (OpenStreetMap buildings + roads) for one area, cached after the first load. */
export async function GET(_request: Request, ctx: RouteContext<"/api/city/[area]">) {
  const { area: raw } = await ctx.params;
  const area = AREAS.find((a) => a === decodeURIComponent(raw));
  if (!area) return Response.json({ error: "Unknown area" }, { status: 404 });
  try {
    const towers = await getRepo().listTowers();
    const city = await getCity(area satisfies Area, towers);
    return Response.json(city, { headers: { "cache-control": "public, max-age=86400" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : "OpenStreetMap is unavailable";
    return Response.json({ error: `Could not load city buildings: ${message}` }, { status: 502 });
  }
}
