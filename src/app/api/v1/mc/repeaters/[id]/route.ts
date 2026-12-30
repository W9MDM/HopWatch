import { NextResponse, type NextRequest } from "next/server";
import { requireModule } from "../../../../../../auth/rbac.ts";
import { effectiveConfig } from "../../../../../../db/appsettings.ts";
import { getRepeaterEvents, getRepeaterNeighbors, getRepeaterOverview, getRepeaterSamples, publicEvent, publicRepeater } from "../../../../../../db/mcrepeater.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// One attached repeater: health, history (?hours=, default 24, up to 2160), direct neighbors, events.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireModule(req, "meshcore");
  if (denied) return denied;
  const { id } = await ctx.params;
  const [r] = (await effectiveConfig()).meshcore.enabled ? await getRepeaterOverview(id) : [];
  if (!r?.enabled) return NextResponse.json({ error: "not found" }, { status: 404 });
  const hours = Number(req.nextUrl.searchParams.get("hours") ?? 24) || 24;
  const [samples, neighbors, events] = await Promise.all([getRepeaterSamples(id, hours), getRepeaterNeighbors(id), getRepeaterEvents(id)]);
  return NextResponse.json({
    network: "meshcore", repeater: publicRepeater(r), samples, neighbors,
    events: events.map(publicEvent),
  });
}
