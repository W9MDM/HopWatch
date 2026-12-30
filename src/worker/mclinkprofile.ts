import type { HopWatchConfig } from "../config/schema.ts";
import { query } from "../db/client.ts";
import { listLinks } from "../db/mcpackets.ts";
import { linkPaths } from "../db/mcpredict.ts";
import { fetchElevations, normalizeSource } from "../lib/elevation.ts";
import { toMysqlUtc } from "../lib/time.ts";

const POINTS = 128;
const PER_RUN = 25;
const MIN_KM = 0.3; // closer than this, terrain says nothing
const MAX_KM = 300;

/** Look up the ground under links that do not have a profile yet, or whose ends moved. Returns how many
 * were stored. A failed lookup is left for the next run. */
export async function refreshLinkProfiles(cfg: HopWatchConfig): Promise<number> {
  if (!cfg.meshcore.enabled) return 0;
  const paths = (await linkPaths(await listLinks(90))).filter((p) => p.distance_km >= MIN_KM && p.distance_km <= MAX_KM);
  const have = new Set((await query<{ station: string; radio: string; path_key: string }>(`SELECT station, radio, path_key FROM mc_link_profile`)).map((r) => `${r.station} ${r.radio} ${r.path_key}`));
  let stored = 0;
  for (const p of paths.filter((x) => !have.has(`${x.station} ${x.radio} ${x.key}`)).slice(0, PER_RUN)) {
    const pts = Array.from({ length: POINTS + 1 }, (_, i) => ({ lat: p.a.lat + ((p.b.lat - p.a.lat) * i) / POINTS, lon: p.a.lon + ((p.b.lon - p.a.lon) * i) / POINTS }));
    const g = await fetchElevations(pts, { source: normalizeSource(cfg.rf.link_budget.elevation_source), url: cfg.rf.link_budget.elevation_url || undefined });
    if (g.some((x) => x === null)) continue;
    await query(
      `INSERT INTO mc_link_profile (station, radio, path_key, distance_km, ground_m, computed_at) VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE path_key=VALUES(path_key), distance_km=VALUES(distance_km), ground_m=VALUES(ground_m), computed_at=VALUES(computed_at)`,
      [p.station, p.radio, p.key, p.distance_km, JSON.stringify(g.map((x) => Math.round(x! * 10) / 10)), toMysqlUtc(new Date())],
    );
    stored++;
  }
  return stored;
}
