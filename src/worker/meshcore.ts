import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { isPlausibleLatLon } from "../lib/geo.ts";
import type { HopWatchConfig } from "../config/schema.ts";

// Phase 1b MeshCore ingest: pull the node set from one or more CoreScope instances over REST and
// upsert into mc_node. Each configured source tags its rows with source_id so a peer CoreScope
// (ChiMesh, OKIMesh) contributes a parallel row for the same pubkey instead of clobbering the
// local one (composite PK is (pubkey, source_id), migration 0072). Idempotent: every row is
// UPSERTed, so running a tick twice is a no-op; the count returned is the number of rows pulled
// across all enabled sources.

interface CoreScopeNode {
  public_key?: string;
  name?: string | null;
  role?: string | null;
  lat?: number | null;
  lon?: number | null;
  first_seen?: string | null;
  last_seen?: string | null;
  last_heard?: string | null;
  advert_count?: number | null;
  battery_mv?: number | null;
  temperature_c?: number | null;
  region_placement?: { regions?: string[] } | null;
}

interface CoreScopeResponse { nodes: CoreScopeNode[] }

interface CoreScopeSource { id: string; name: string; url: string; enabled: boolean; timeout_seconds?: number }

/** Fetch timeout for one source: its configured seconds, clamped to the schema's 5..50 range. */
export function sourceTimeoutMs(src: { timeout_seconds?: number }): number {
  const s = Number(src.timeout_seconds);
  return (Number.isFinite(s) ? Math.min(50, Math.max(5, Math.round(s))) : 10) * 1000;
}

interface MeshCoreConfigShape {
  enabled?: boolean;
  corescope?: {
    enabled?: boolean;
    url?: string;
    poll_seconds?: number;
    sources?: CoreScopeSource[];
  };
}

/** Normalise a CoreScope timestamp (ISO 8601) to a MySQL DATETIME(3) UTC string, falling back to
 *  the current wall clock if it is missing or unparseable. */
function tsOrNow(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  return toMysqlUtc(Number.isFinite(t) ? new Date(t) : new Date());
}

function validHex64(k: string): boolean { return /^[0-9a-f]{64}$/i.test(k); }

/** Resolve the list of CoreScope sources to poll this tick. Honours the sources list when set,
 *  and falls back to the legacy single url as id='local' so an unmigrated install keeps working. */
function resolveSources(mc: MeshCoreConfigShape): CoreScopeSource[] {
  const cs = mc.corescope;
  if (!cs?.enabled) return [];
  const list = Array.isArray(cs.sources) ? cs.sources.filter((s) => s && s.url && s.enabled !== false) : [];
  if (list.length > 0) return list.map((s) => ({ id: s.id || "local", name: s.name || s.id, url: s.url, enabled: true, timeout_seconds: s.timeout_seconds }));
  const url = (cs.url || "").trim();
  if (!url) return [];
  return [{ id: "local", name: "local", url, enabled: true }];
}

async function pullOne(src: CoreScopeSource): Promise<number> {
  const base = src.url.replace(/\/+$/, "");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), sourceTimeoutMs(src));
  let data: CoreScopeResponse;
  try {
    const r = await fetch(`${base}/api/nodes`, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!r.ok) { console.log(`[worker] meshcore corescope ${src.id} fetch ${r.status}`); return 0; }
    data = await r.json() as CoreScopeResponse;
  } catch (e) {
    console.log(`[worker] meshcore corescope ${src.id} unreachable: ${(e as Error).message}`);
    return 0;
  } finally { clearTimeout(timer); }
  const rows = Array.isArray(data?.nodes) ? data.nodes : [];
  if (rows.length === 0) return 0;

  let n = 0;
  for (const node of rows) {
    const pk = (node.public_key || "").toLowerCase();
    if (!validHex64(pk)) continue;
    const firstSeen = tsOrNow(node.first_seen);
    const lastHeard = tsOrNow(node.last_heard || node.last_seen);
    const region = node.region_placement?.regions?.[0] || null;
    const hasPos = isPlausibleLatLon(node.lat, node.lon);
    await query(
      `INSERT INTO mc_node
         (pubkey, name, role, lat, lon, position_source, first_seen, last_heard, source, source_id,
          advert_count, region, battery_mv, temperature_c, raw_json)
       VALUES (?,?,?,?,?,?,?,?,'corescope',?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         name=VALUES(name), role=VALUES(role),
         lat=VALUES(lat), lon=VALUES(lon),
         position_source=VALUES(position_source),
         last_heard=GREATEST(last_heard, VALUES(last_heard)),
         advert_count=VALUES(advert_count), region=VALUES(region),
         battery_mv=VALUES(battery_mv), temperature_c=VALUES(temperature_c),
         raw_json=VALUES(raw_json)`,
      [
        pk,
        node.name ?? null,
        node.role ?? null,
        hasPos ? node.lat : null,
        hasPos ? node.lon : null,
        hasPos ? "corescope" : null,
        firstSeen,
        lastHeard,
        src.id,
        typeof node.advert_count === "number" ? node.advert_count : 0,
        region,
        typeof node.battery_mv === "number" ? node.battery_mv : null,
        typeof node.temperature_c === "number" ? node.temperature_c : null,
        JSON.stringify(node),
      ],
    );
    n++;
  }
  return n;
}

/**
 * Pull the current node set from every enabled CoreScope source and upsert into mc_node. Returns
 * the total count pulled across sources (0 when the subsystem is disabled or no source is
 * reachable). One source failing does not block the others.
 */
export async function pullMeshcoreFromCoreScope(cfg: HopWatchConfig): Promise<number> {
  const mc = (cfg as unknown as { meshcore?: MeshCoreConfigShape }).meshcore;
  if (!mc?.enabled) return 0;
  const sources = resolveSources(mc);
  if (sources.length === 0) return 0;
  // In parallel: each source has its own timeout, so a slow peer cannot hold up the others.
  const counts = await Promise.all(sources.map((src) => pullOne(src)));
  return counts.reduce((a, b) => a + b, 0);
}
