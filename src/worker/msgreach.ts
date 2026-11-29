import { query, getPool } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";

// Message reachability. For each text broadcast whose receptions have settled, record how many
// distinct RF gateways heard it and which (message_reach + message_reach_gateway). Incremental:
// only messages without a row yet are processed, oldest first, in bounded batches, so a backlog
// (first deploy) drains over a few ticks instead of one huge query.
//
// Rule 4: only on-air receptions count. mqtt_self (the sender uplinking its own packet) and
// mqtt_injected copies say nothing about who heard it over RF, so a message that only its own
// node uplinked has reach 0.

const SETTLE_MS = 60 * 60_000;      // receptions of a packet arrive within the dedup window; 1h is generous
const LOOKBACK_DAYS = 7;            // first deploy backfills a week; older history is left alone
const BATCH = 400;

export async function computeMessageReach(): Promise<number> {
  const settled = toMysqlUtc(new Date(Date.now() - SETTLE_MS));
  const pending = await query<{ id: number; observed_at: string; from_node_id: number; channel_id: string | null; source_packet_id: number }>(
    `SELECT t.id, t.observed_at, t.from_node_id, t.channel_id, t.source_packet_id
     FROM text_message t
     LEFT JOIN message_reach mr ON mr.text_message_id = t.id
     WHERE mr.text_message_id IS NULL
       AND t.to_node_id IS NULL AND t.is_reaction = 0 AND t.source_packet_id IS NOT NULL
       AND t.observed_at >= (UTC_TIMESTAMP() - INTERVAL ${LOOKBACK_DAYS} DAY) AND t.observed_at < ?
     ORDER BY t.observed_at LIMIT ${BATCH}`,
    [settled],
  );
  if (!pending.length) return 0;

  const ids = [...new Set(pending.map((p) => Number(p.source_packet_id)))];
  const times = pending.map((p) => new Date(String(p.observed_at).replace(" ", "T") + "Z").getTime());
  // rx_time window keeps the scan to the partitions that can hold these receptions (partition-key rule).
  const from = toMysqlUtc(new Date(Math.min(...times) - 15 * 60_000));
  const to = toMysqlUtc(new Date(Math.max(...times) + SETTLE_MS));
  const heard = await query<{ packet_id: number; gateway_id: number; direct: number }>(
    `SELECT packet_id, gateway_id, MAX(reception_class = 'rf_direct') AS direct
     FROM receptions
     WHERE packet_id IN (${ids.map(() => "?").join(",")}) AND rx_time >= ? AND rx_time < ?
       AND reception_class IN ('rf_direct','rf_direct_low_conf','rf_relayed','unknown')
     GROUP BY packet_id, gateway_id`,
    [...ids, from, to],
  );
  const byPacket = new Map<number, { gateway_id: number; direct: number }[]>();
  for (const h of heard) {
    const list = byPacket.get(Number(h.packet_id)) ?? [];
    list.push({ gateway_id: Number(h.gateway_id), direct: Number(h.direct) ? 1 : 0 });
    byPacket.set(Number(h.packet_id), list);
  }

  const now = toMysqlUtc(new Date());
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    for (const p of pending) {
      const gws = byPacket.get(Number(p.source_packet_id)) ?? [];
      await conn.execute(
        `INSERT IGNORE INTO message_reach (text_message_id, observed_at, from_node_id, channel_id, gateways, direct, computed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [p.id, p.observed_at, p.from_node_id, p.channel_id, gws.length, gws.filter((g) => g.direct).length, now],
      );
      if (gws.length) {
        await conn.query(
          `INSERT IGNORE INTO message_reach_gateway (text_message_id, gateway_id, direct, observed_at) VALUES ?`,
          [gws.map((g) => [p.id, g.gateway_id, g.direct, p.observed_at])],
        );
      }
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return pending.length;
}
