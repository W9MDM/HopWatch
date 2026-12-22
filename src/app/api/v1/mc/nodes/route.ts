import { NextResponse, type NextRequest } from "next/server";
import { requireModule, resolveAccess } from "../../../../../auth/rbac.ts";
import { fuzzDecimalsFor, fuzzLatLon } from "../../../../../lib/fuzz.ts";
import { effectiveConfig } from "../../../../../db/appsettings.ts";
import { query } from "../../../../../db/client.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Public read-only API for MeshCore nodes. Gated by the meshcore RBAC module so an operator
// can expose or hide the MeshCore layer to visitors independently of Meshtastic. Returns an
// empty list when the subsystem is disabled so the map layer stays empty without erroring.
interface McNodeRow {
  pubkey: string;
  name: string | null;
  role: string | null;
  lat: number | null;
  lon: number | null;
  position_source: string | null;
  first_seen: string;
  last_heard: string;
  source: string;
  source_id: string;
  advert_count: number;
  region: string | null;
  battery_mv: number | null;
  temperature_c: number | null;
}

export async function GET(req: NextRequest) {
  const forbidden = await requireModule(req, "meshcore");
  if (forbidden) return forbidden;
  const cfg = await effectiveConfig();
  const mc = (cfg as unknown as { meshcore?: { enabled?: boolean } }).meshcore;
  if (!mc?.enabled) return NextResponse.json({ network: "meshcore", nodes: [] });
  const rows = await query<McNodeRow>(
    `SELECT pubkey, name, role, lat, lon, position_source, first_seen, last_heard,
            source, source_id, advert_count, region, battery_mv, temperature_c
       FROM mc_node ORDER BY last_heard DESC LIMIT 2000`,
  );
  // Same public fuzz grid as the Meshtastic map API (server.privacy.fuzz_positions).
  const dec = fuzzDecimalsFor(cfg, (await resolveAccess(req)).admin);
  return NextResponse.json({ network: "meshcore", nodes: fuzzLatLon(rows, dec) });
}
