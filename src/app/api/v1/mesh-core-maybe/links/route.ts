import { NextResponse, type NextRequest } from "next/server";
import { effectiveConfig } from "../../../../../db/appsettings.ts";
import { computeLos } from "../../../../../lib/los.ts";
import { haversineKm } from "../../../../../lib/geo.ts";
import { MESHCORE_SITES } from "../../../../../lib/meshcore-sites.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Terrain line-of-sight for candidate MeshCore backbone links (the hidden /mesh-core-maybe page).
// Read-only, and it only ever evaluates the fixed candidate-site set (no client-supplied
// coordinates), so it cannot be used to probe arbitrary points. Each tower-to-tower pair is run
// through computeLos against USGS 3DEP elevation; results are cached per height via the persistent
// elevation_cache plus a short in-process memo so repeat page loads are cheap.

const FT_TO_M = 0.3048;
const MAX_LINK_KM = 55; // past this a 915 MHz tower hop is not a reliable backbone link
const K_NEAREST = 6;    // cap each site's candidate links so dense clusters do not explode
const SAMPLES = 24;     // terrain samples per path: enough over 20-50 km, keeps each fetch small
const TTL_MS = 10 * 60 * 1000;
const BATCH = 6;        // concurrent LOS computes, to stay polite to the elevation source

interface Link {
  a_id: number; b_id: number;
  a: [number, number]; b: [number, number];
  distance_km: number; clear: boolean; has_terrain: boolean; clearance_m: number | null;
}
const memo = new Map<string, { at: number; links: Link[] }>();

// Undirected candidate graph: each site linked to its nearest few neighbors within range.
function candidatePairs(): Array<[number, number]> {
  const edges = new Map<string, [number, number]>();
  for (const s of MESHCORE_SITES) {
    const near = MESHCORE_SITES
      .filter((t) => t.id !== s.id)
      .map((t) => ({ t, d: haversineKm({ lat: s.lat, lon: s.lon }, { lat: t.lat, lon: t.lon }) }))
      .filter((x) => x.d <= MAX_LINK_KM)
      .sort((x, y) => x.d - y.d)
      .slice(0, K_NEAREST);
    for (const { t } of near) {
      const lo = Math.min(s.id, t.id), hi = Math.max(s.id, t.id);
      const key = `${lo}-${hi}`;
      if (!edges.has(key)) edges.set(key, [lo, hi]);
    }
  }
  return [...edges.values()];
}

async function runBatched<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += n) {
    out.push(...(await Promise.all(items.slice(i, i + n).map(fn))));
  }
  return out;
}

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  let heightFt = Number(sp.get("height_ft"));
  if (!Number.isFinite(heightFt)) heightFt = 200;
  heightFt = Math.min(2000, Math.max(10, Math.round(heightFt)));
  const antennaM = heightFt * FT_TO_M;

  const lb = ((await effectiveConfig()).rf as Record<string, any>)?.link_budget ?? {};
  const source = lb.elevation_source === "open_elevation" ? "open_elevation" : "usgs_3dep";
  const elevationUrl = String(lb.elevation_url ?? "") || undefined;

  const key = `${heightFt}|${source}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) {
    return NextResponse.json({ height_ft: heightFt, source, cached: true, links: hit.links });
  }

  const byId = new Map(MESHCORE_SITES.map((s) => [s.id, s]));
  const links = await runBatched(candidatePairs(), BATCH, async ([aId, bId]) => {
    const a = byId.get(aId)!, b = byId.get(bId)!;
    const los = await computeLos(
      { lat: a.lat, lon: a.lon, antennaM },
      { lat: b.lat, lon: b.lon, antennaM },
      { source, elevationUrl, samples: SAMPLES },
    );
    return {
      a_id: aId, b_id: bId,
      a: [a.lon, a.lat] as [number, number], b: [b.lon, b.lat] as [number, number],
      distance_km: Math.round(los.distance_km * 10) / 10,
      clear: los.has_terrain && !los.obstructed,
      has_terrain: los.has_terrain,
      clearance_m: los.clearance_m == null ? null : Math.round(los.clearance_m),
    };
  });

  memo.set(key, { at: Date.now(), links });
  return NextResponse.json({ height_ft: heightFt, source, cached: false, links });
}
