import { NextResponse, type NextRequest } from "next/server";
import { requireModule } from "../../../../../auth/rbac.ts";
import { effectiveConfig } from "../../../../../db/appsettings.ts";
import { listObservers, listReceptions } from "../../../../../db/mcpackets.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// MeshCore packets heard over the air, newest first (?limit=, default 100, up to 500), and the stations
// that reported them. No packet contents: HopWatch does not keep any.
export async function GET(req: NextRequest) {
  const denied = await requireModule(req, "meshcore");
  if (denied) return denied;
  if (!(await effectiveConfig()).meshcore.enabled) return NextResponse.json({ network: "meshcore", stations: [], receptions: [] });
  const [stations, receptions] = await Promise.all([listObservers(), listReceptions(Number(req.nextUrl.searchParams.get("limit") ?? 100))]);
  return NextResponse.json({ network: "meshcore", stations, receptions });
}
