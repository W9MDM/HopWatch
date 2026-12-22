import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import type { HopWatchConfig } from "../config/schema.ts";

// Recompute per-node mobility from each node's own GPS track. A node whose valid fixes span more
// than `mobile_span_deg` in latitude or longitude (over at least `mobile_min_fixes` fixes) is moving,
// not a fixed site. The /wardrive heat map excludes coverage samples heard by a mobile gateway,
// because a receiver traveling with a transmitter hears it strongly the whole way and paints a false
// coverage trail. All-time (not windowed): a node that road-tripped last month produced bad samples
// then, so its whole history stays suspect. Only 0,0 / out-of-range junk fixes are excluded from the
// span so one bad fix cannot falsely flag a stationary node. Runs on the worker's slow loop.
//
// Incremental (migration 0080). The fix count and lat/lon bounds are mergeable, so each run folds
// only the events added since the last run (an event_id watermark) into running bounds on
// node_mobility, then re-derives the spans and the flag from them. Re-aggregating the whole table
// took 17 s or more per run and was most of the install's slow queries. A side effect is that
// history pruned by retention still counts, which is what "all-time" always meant.

const WATERMARK_KEY = "mobility_event_watermark";
const VALID_FIX = "latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND NOT (latitude = 0 AND longitude = 0)";

export async function runMobility(cfg: HopWatchConfig): Promise<number> {
  const span = cfg.wardrive.mobile_span_deg;
  const minFixes = cfg.wardrive.mobile_min_fixes;

  const [mx] = await query<{ m: number | null }>(`SELECT MAX(event_id) m FROM node_position_events`);
  const maxId = Number(mx?.m ?? 0);
  const [wmRow] = await query<{ sval: string | null }>(`SELECT sval FROM app_setting WHERE skey = ?`, [WATERMARK_KEY]);
  const wm = Number(wmRow?.sval ?? 0) || 0;

  const cols = "node_id, fixes, min_lat, max_lat, min_lon, max_lon, lat_span, lon_span, is_mobile, computed_at";
  const agg = `SELECT node_id, COUNT(*), MIN(latitude), MAX(latitude), MIN(longitude), MAX(longitude), 0, 0, 0, UTC_TIMESTAMP()
               FROM node_position_events`;
  if (wm <= 0 || wm > maxId) {
    // First run after the upgrade, or the events table was reset: one full rebuild.
    await query(`REPLACE INTO node_mobility (${cols}) ${agg} WHERE event_id <= ? AND ${VALID_FIX} GROUP BY node_id`, [maxId]);
  } else if (maxId > wm) {
    await query(
      `INSERT INTO node_mobility (${cols}) ${agg} WHERE event_id > ? AND event_id <= ? AND ${VALID_FIX} GROUP BY node_id
       ON DUPLICATE KEY UPDATE
         fixes   = fixes + VALUES(fixes),
         min_lat = LEAST(COALESCE(min_lat, VALUES(min_lat)), VALUES(min_lat)),
         max_lat = GREATEST(COALESCE(max_lat, VALUES(max_lat)), VALUES(max_lat)),
         min_lon = LEAST(COALESCE(min_lon, VALUES(min_lon)), VALUES(min_lon)),
         max_lon = GREATEST(COALESCE(max_lon, VALUES(max_lon)), VALUES(max_lon))`,
      [wm, maxId],
    );
  }
  if (maxId > 0 && maxId !== wm) {
    await query(
      `INSERT INTO app_setting (skey, sval, updated_at) VALUES (?,?,?)
       ON DUPLICATE KEY UPDATE sval = VALUES(sval), updated_at = VALUES(updated_at)`,
      [WATERMARK_KEY, String(maxId), toMysqlUtc(new Date())],
    );
  }

  // Spans and the flag are re-derived for every row (a few thousand) each run, because the span and
  // fix-count thresholds are settings an admin can change at any time. Each expression reads only
  // stored bounds, never another column assigned in this statement.
  await query(
    `UPDATE node_mobility
        SET lat_span = COALESCE(max_lat - min_lat, lat_span),
            lon_span = COALESCE(max_lon - min_lon, lon_span),
            is_mobile = (fixes >= ? AND (COALESCE(max_lat - min_lat, lat_span) > ? OR COALESCE(max_lon - min_lon, lon_span) > ?)),
            computed_at = UTC_TIMESTAMP()`,
    [minFixes, span, span],
  );
  const c = await query<{ c: number }>(`SELECT COUNT(*) c FROM node_mobility WHERE is_mobile = 1`);
  const n = Number(c[0]?.c ?? 0);
  const folded = wm <= 0 || wm > maxId ? "full rebuild" : maxId > wm ? `${maxId - wm} new event(s)` : "no new events";
  console.log(`[worker] mobility: ${n} node(s) flagged mobile (span > ${span} deg), ${folded}`);
  return n;
}
