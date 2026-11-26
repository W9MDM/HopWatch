import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import type { HopWatchConfig } from "../config/schema.ts";

// Phase 1b MeshCore ingest: pull the node set from a local CoreScope instance over its REST API
// and upsert into mc_node. CoreScope already decodes MeshCore adverts into structured JSON, so this
// gets a working MeshCore layer onto the map before the native MQTT ingest (Phase 2) is built. The
// worker owns this loop (not ingest): it is a read-every-30-seconds polling job, not a message
// stream. Idempotent: every row is UPSERTed, so running a tick twice is a no-op; the count that
// returns is the number of rows pulled, not the number of rows actually changed.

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

interface CoreScopeResponse {
  nodes: CoreScopeNode[];
}

/** Normalise a CoreScope timestamp (ISO 8601) to a MySQL DATETIME(3) UTC string, falling back to
 *  the current wall clock if it is missing or unparseable. */
function tsOrNow(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  return toMysqlUtc(Number.isFinite(t) ? new Date(t) : new Date());
}

function validHex64(k: string): boolean {
  return /^[0-9a-f]{64}$/i.test(k);
}

/**
 * Pull the current node set from CoreScope and upsert into mc_node. Returns the count pulled
 * (0 when the subsystem is disabled, the fetch fails, or CoreScope returns nothing). Safe to
 * call from a guardedInterval: one tick per poll_seconds.
 */
export async function pullMeshcoreFromCoreScope(cfg: HopWatchConfig): Promise<number> {
  const mc = (cfg as unknown as { meshcore?: { enabled?: boolean; corescope?: { enabled?: boolean; url?: string } } }).meshcore;
  if (!mc?.enabled || !mc.corescope?.enabled) return 0;
  const base = (mc.corescope.url || "http://127.0.0.1:3200").replace(/\/+$/, "");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  let data: CoreScopeResponse;
  try {
    const r = await fetch(`${base}/api/nodes`, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!r.ok) { console.log(`[worker] meshcore corescope fetch ${r.status}`); return 0; }
    data = await r.json() as CoreScopeResponse;
  } catch (e) {
    console.log(`[worker] meshcore corescope unreachable: ${(e as Error).message}`);
    return 0;
  } finally {
    clearTimeout(timer);
  }
  const rows = Array.isArray(data?.nodes) ? data.nodes : [];
  if (rows.length === 0) return 0;

  let n = 0;
  for (const node of rows) {
    const pk = (node.public_key || "").toLowerCase();
    if (!validHex64(pk)) continue;
    const firstSeen = tsOrNow(node.first_seen);
    const lastHeard = tsOrNow(node.last_heard || node.last_seen);
    const region = node.region_placement?.regions?.[0] || null;
    const hasPos = typeof node.lat === "number" && typeof node.lon === "number";
    await query(
      `INSERT INTO mc_node
         (pubkey, name, role, lat, lon, position_source, first_seen, last_heard, source,
          advert_count, region, battery_mv, temperature_c, raw_json)
       VALUES (?,?,?,?,?,?,?,?,'corescope',?,?,?,?,?)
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
