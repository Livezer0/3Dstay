import { env } from "@/lib/env";
import { buildIcal } from "@/lib/ical";
import { getRepo } from "@/lib/repo";

/** Public .ics feed for Airbnb to import: ONLY native bookings + manual blocks. */
export async function GET(request: Request, ctx: RouteContext<"/api/ical/export/[unitId]">) {
  const { unitId } = await ctx.params;
  const id = unitId.replace(/\.ics$/i, "");
  const repo = getRepo();
  const unit = await repo.getUnit(id);
  if (!unit) return new Response("Not found", { status: 404 });
  const blocks = (await repo.listBlocks([id])).filter((b) => b.source === "native" || b.source === "manual");
  const domain = new URL(env.siteUrl || new URL(request.url).origin).hostname;
  const body = buildIcal(blocks, { unitTitle: unit.title, domain });
  return new Response(body, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `inline; filename="manila3d-${id}.ics"`,
      "cache-control": "no-store",
    },
  });
}
