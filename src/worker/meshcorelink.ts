import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { computeLos } from "../lib/los.ts";
import { haversineKm } from "../lib/geo.ts";
import { normalizeSource } from "../lib/elevation.ts";
import { MESHCORE_SITES } from "../lib/meshcore-sites.ts";
import type { HopWatchConfig } from "../config/schema.ts";

// Precompute terrain line-of-sight for the candidate MeshCore backbone links shown on the hidden
// /mesh-core-maybe page. Runs in the worker (never on a web request): terrain is static, so each
// pair is sampled once and stored, and later runs only fill in pairs that are still missing. The
// stored clearance is at 0 m antenna height; the page adds the chosen tower height to color each
// link (see the migration note on why that is exact for equal tower heights).

const MAX_LINK_KM = 55; // past this a 915 MHz tower hop is not a reliable backbone link
const K_NEAREST = 6;    // cap each site's candidate links so dense clusters do not explode
const SAMPLES = 24;     // terrain samples per path
const BATCH = 4;        // concurrent elevation lookups: modest, this is background work

// Undirected candidate graph: each site to its nearest few neighbors within range.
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
      edges.set(`${lo}-${hi}`, [lo, hi]);
    }
  }
  return [...edges.values()];
}

/**
 * Compute and store any candidate backbone links not yet in meshcore_link (or stored under a
 * different elevation source). Returns the number of links newly stored this run. Idempotent and
 * self-healing: a pair whose elevation lookup fails is simply not stored and is retried next run.
 */
export async function refreshMeshcoreLinks(cfg: HopWatchConfig): Promise<number> {
  const lb = (cfg.rf as Record<string, any>)?.link_budget ?? {};
  const source = normalizeSource(lb.elevation_source);
  const elevationUrl = String(lb.elevation_url ?? "") || undefined;
  const byId = new Map(MESHCORE_SITES.map((s) => [s.id, s]));

  const existing = await query<{ a_id: number; b_id: number; source: string }>(
    "SELECT a_id, b_id, source FROM meshcore_link",
  );
  const done = new Set(existing.filter((r) => r.source === source).map((r) => `${r.a_id}-${r.b_id}`));
  const todo = candidatePairs().filter(([a, b]) => !done.has(`${a}-${b}`));
  if (todo.length === 0) return 0;

  let stored = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const slice = todo.slice(i, i + BATCH);
    const results = await Promise.all(slice.map(async ([aId, bId]) => {
      const a = byId.get(aId)!, b = byId.get(bId)!;
      const los = await computeLos(
        { lat: a.lat, lon: a.lon, antennaM: 0 },
        { lat: b.lat, lon: b.lon, antennaM: 0 },
        { source, elevationUrl, samples: SAMPLES },
      ).catch(() => null);
      return { aId, bId, los };
    }));
    for (const { aId, bId, los } of results) {
      if (!los || !los.has_terrain || los.clearance_m == null) continue; // retry next run
      await query(
        `INSERT INTO meshcore_link (a_id, b_id, distance_km, clearance_base_m, source, computed_at)
         VALUES (?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE distance_km=VALUES(distance_km), clearance_base_m=VALUES(clearance_base_m),
           source=VALUES(source), computed_at=VALUES(computed_at)`,
        [aId, bId, los.distance_km, los.clearance_m, source, toMysqlUtc(new Date())],
      );
      stored++;
    }
  }
  return stored;
}
