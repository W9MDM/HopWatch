import { NextResponse, type NextRequest } from "next/server";
import { requireModule } from "../../../../../auth/rbac.ts";
import { effectiveConfig } from "../../../../../db/appsettings.ts";
import { getRepeaterOverview, publicRepeater } from "../../../../../db/mcrepeater.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Health of the attached MeshCore repeaters. Public read behind the meshcore module; addresses, errors
// and radio setup are not included for anyone (the admin route has them).
export async function GET(req: NextRequest) {
  const denied = await requireModule(req, "meshcore");
  if (denied) return denied;
  if (!(await effectiveConfig()).meshcore.enabled) return NextResponse.json({ network: "meshcore", repeaters: [] });
  const rows = (await getRepeaterOverview()).filter((r) => r.enabled);
  return NextResponse.json({ network: "meshcore", repeaters: rows.map(publicRepeater) });
}
