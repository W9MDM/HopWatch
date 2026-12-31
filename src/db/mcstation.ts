import { getPool, query } from "./client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import type { StationSample, StationStatus } from "../meshcore/stationstatus.ts";

/** Store one station health report. `nowMs` is when it arrived: station clocks are not always right. */
export async function storeStationStatus(s: StationStatus, sample: StationSample, nowMs: number): Promise<void> {
  const at = toMysqlUtc(new Date(nowMs));
  await query(
    `INSERT INTO mc_station_status (pubkey, name, region, model, reported_at, uptime_s, battery_mv, noise_floor_dbm, queue_len)
       VALUES (?,?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), region=VALUES(region), model=COALESCE(VALUES(model), model),
       reported_at=VALUES(reported_at), uptime_s=VALUES(uptime_s), battery_mv=VALUES(battery_mv),
       noise_floor_dbm=VALUES(noise_floor_dbm), queue_len=VALUES(queue_len)`,
    [s.pubkey, s.name, s.region, s.model, at, s.uptime_s, s.battery_mv, s.noise_floor_dbm, s.queue_len],
  );
  await query(
    `INSERT INTO mc_station_sample (pubkey, sampled_at, battery_mv, noise_floor_dbm, tx_air_pct, rx_air_pct, error_delta) VALUES (?,?,?,?,?,?,?)`,
    [s.pubkey, at, sample.battery_mv, sample.noise_floor_dbm, sample.tx_air_pct, sample.rx_air_pct, sample.error_delta],
  );
}

export async function pruneStationSamples(days: number): Promise<void> {
  await getPool().execute(`DELETE FROM mc_station_sample WHERE sampled_at < (UTC_TIMESTAMP() - INTERVAL ? DAY) LIMIT 50000`, [days]);
}
