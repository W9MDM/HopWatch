import { NextResponse, type NextRequest } from "next/server";
import { requireModule } from "../../../../../auth/rbac.ts";
import { effectiveConfig } from "../../../../../db/appsettings.ts";
import { listLinks } from "../../../../../db/mcpackets.ts";
import { linkPredictions } from "../../../../../db/mcpredict.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// MeshCore links: which radios each station hears, and how well (?days=, default 30, up to 365).
export async function GET(req: NextRequest) {
  const denied = await requireModule(req, "meshcore");
  if (denied) return denied;
  const cfg = await effectiveConfig();
  if (!cfg.meshcore.enabled) return NextResponse.json({ network: "meshcore", links: [] });
  const links = await listLinks(Number(req.nextUrl.searchParams.get("days") ?? 30));
  const pred = await linkPredictions(links, cfg);
  return NextResponse.json({ network: "meshcore", links: links.map((l) => { const p = pred.get(`${l.station} ${l.from}`); return { ...l, predicted: p ? { ...p, distance_km: Math.round(p.distance_km) } : null }; }) });
}
