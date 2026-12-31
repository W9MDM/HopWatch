import { NextResponse, type NextRequest } from "next/server";
import { requireModule } from "../../../../../auth/rbac.ts";
import { effectiveConfig } from "../../../../../db/appsettings.ts";
import { getMcDashboard } from "../../../../../db/mcdashboard.ts";
import { dashRange, dashScope } from "../../../../../meshcore/dashboard.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Everything on the MeshCore dashboard in one reply. ?hours= is 24, 168 or 720; ?scope=ours lists nodes
// new to our stations, all lists nodes new to every network HopWatch follows.
export async function GET(req: NextRequest) {
  const denied = await requireModule(req, "meshcore");
  if (denied) return denied;
  const cfg = await effectiveConfig();
  if (!cfg.meshcore.enabled) return NextResponse.json({ error: "MeshCore is turned off" }, { status: 404 });
  const q = req.nextUrl.searchParams;
  return NextResponse.json(await getMcDashboard(cfg, dashRange(q.get("hours")), dashScope(q.get("scope"))));
}
