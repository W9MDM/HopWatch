import type { ResultSetHeader } from "mysql2";
import { getPool, query } from "./client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { buildLinks, type LinkDay, type McLink, type Radio } from "../meshcore/links.ts";
import type { McReception } from "../meshcore/reception.ts";

/** Store one heard copy. Returns false when it was already stored. */
export async function storeReception(rx: McReception): Promise<boolean> {
  const pool = getPool();
  const at = toMysqlUtc(new Date(rx.heard_ms));
  const [p] = await pool.execute<ResultSetHeader>(
    `INSERT INTO mc_packet (hash, first_heard_at, last_heard_at, payload_type, sender_pubkey, payload_bytes)
       VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id), first_heard_at=LEAST(first_heard_at, VALUES(first_heard_at)),
       last_heard_at=GREATEST(last_heard_at, VALUES(last_heard_at)), sender_pubkey=COALESCE(sender_pubkey, VALUES(sender_pubkey))`,
    [rx.hash, at, at, rx.payload_type, rx.sender, rx.payload_bytes],
  );
  const [r] = await pool.execute<ResultSetHeader>(
    `INSERT IGNORE INTO mc_reception (packet_id, heard_at, observer_pubkey, rssi, snr, route_type, hops, via_hash, path, path_hash_size)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [p.insertId, at, rx.observer, rx.rssi, rx.snr, rx.route_type, rx.hops, rx.via_hash, rx.path, rx.path_hash_size],
  );
  if (r.affectedRows === 0) return false;
  await pool.execute(`UPDATE mc_packet SET reception_count = reception_count + 1 WHERE id=?`, [p.insertId]);
  await pool.execute(
    `INSERT INTO mc_observer (pubkey, name, region, first_heard_at, last_heard_at) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), region=COALESCE(VALUES(region), region),
       last_heard_at=GREATEST(last_heard_at, VALUES(last_heard_at))`,
    [rx.observer, rx.observer_name, rx.region, at, at],
  );
  return true;
}

export interface ObserverRow { pubkey: string; name: string | null; region: string | null; first_heard_at: string; last_heard_at: string; day: number; day_direct: number }
export async function listObservers(): Promise<ObserverRow[]> {
  const rows = await query<ObserverRow>(
    `SELECT o.pubkey, o.name, o.region, o.first_heard_at, o.last_heard_at, COALESCE(d.n, 0) AS day, COALESCE(d.direct, 0) AS day_direct
       FROM mc_observer o
       LEFT JOIN (SELECT observer_pubkey, COUNT(*) n, SUM(hops = 0) direct FROM mc_reception
                   WHERE heard_at >= (UTC_TIMESTAMP() - INTERVAL 1 DAY) GROUP BY observer_pubkey) d ON d.observer_pubkey = o.pubkey
      ORDER BY o.last_heard_at DESC`,
  );
  return rows.map((r) => ({ ...r, day: Number(r.day), day_direct: Number(r.day_direct) }));
}

export interface ReceptionRow {
  id: number; heard_at: string; hash: string; payload_type: number; sender_pubkey: string | null; sender_name: string | null;
  observer_pubkey: string; observer_name: string | null; rssi: number; snr: number | null; hops: number | null; via_hash: string; via_name: string | null;
}

export async function listReceptions(limit = 100): Promise<ReceptionRow[]> {
  const rows = await query<Omit<ReceptionRow, "via_name">>(
    `SELECT r.id, r.heard_at, p.hash, p.payload_type, p.sender_pubkey,
            (SELECT MAX(n.name) FROM mc_node n WHERE n.pubkey = p.sender_pubkey) AS sender_name,
            r.observer_pubkey, o.name AS observer_name, r.rssi, r.snr, r.hops, r.via_hash
       FROM mc_reception r JOIN mc_packet p ON p.id = r.packet_id LEFT JOIN mc_observer o ON o.pubkey = r.observer_pubkey
      ORDER BY r.heard_at DESC, r.id DESC LIMIT ${Math.min(500, Math.max(1, Math.floor(limit) || 100))}`,
  );
  const names = await relayNames(rows.map((r) => r.via_hash));
  return rows.map((r) => ({ ...r, via_name: names.get(r.via_hash) ?? null }));
}

/** Names for relay hashes. A hash is only the first 1 to 3 bytes of a key, so several nodes can share
 * one: a name is returned only when exactly one known repeater matches. */
export async function relayNames(hashes: string[]): Promise<Map<string, string>> {
  const r = await resolveRadios(hashes.filter((h) => h.length < 64));
  return new Map([...r].flatMap(([h, x]) => (x.name ? [[h, x.name] as const] : [])));
}

/** Delete receptions and packets older than `days`, a bounded batch at a time. */
export async function prunePackets(days: number): Promise<void> {
  const pool = getPool();
  await pool.execute(`DELETE FROM mc_reception WHERE heard_at < (UTC_TIMESTAMP() - INTERVAL ? DAY) LIMIT 50000`, [days]);
  await pool.execute(`DELETE FROM mc_packet WHERE last_heard_at < (UTC_TIMESTAMP() - INTERVAL ? DAY) LIMIT 50000`, [days]);
}

/** Radios for relay hashes and whole keys. A hash resolves only when exactly one known repeater has it. */
async function resolveRadios(froms: string[]): Promise<Map<string, Radio>> {
  const hashes = [...new Set(froms.filter((h) => /^([0-9a-f]{2}){1,3}$/.test(h)))];
  const keys = [...new Set(froms.filter((h) => /^[0-9a-f]{64}$/.test(h)))];
  const out = new Map<string, Radio>();
  if (keys.length > 0) {
    const rows = await query<{ pubkey: string; name: string | null }>(
      `SELECT pubkey, MAX(name) AS name FROM mc_node WHERE pubkey IN (${keys.map(() => "?").join(",")}) GROUP BY pubkey`, keys);
    const names = new Map(rows.map((r) => [r.pubkey.toLowerCase(), r.name]));
    for (const k of keys) out.set(k, { pubkey: k, name: names.get(k) ?? null });
  }
  if (hashes.length > 0) {
    const rows = await query<{ pubkey: string; name: string | null }>(
      `SELECT pubkey, MAX(name) AS name FROM mc_node WHERE role IN ('repeater','room_server','room') AND (${hashes.map(() => "pubkey LIKE ?").join(" OR ")}) GROUP BY pubkey`,
      hashes.map((h) => `${h}%`));
    for (const h of hashes) {
      const m = rows.filter((r) => r.pubkey.toLowerCase().startsWith(h));
      if (m.length === 1) out.set(h, { pubkey: m[0]!.pubkey.toLowerCase(), name: m[0]!.name });
    }
  }
  return out;
}

const FROM_SQL = `CASE WHEN r.hops > 0 THEN r.via_hash ELSE p.sender_pubkey END`;
const LINK_WHERE = `r.hops IS NOT NULL AND (r.hops > 0 OR p.sender_pubkey IS NOT NULL)`;

export async function listLinks(days: number): Promise<McLink[]> {
  const d = Math.min(365, Math.max(1, Math.floor(days) || 30));
  const rows = await query<LinkDay>(
    `SELECT r.observer_pubkey AS station, ${FROM_SQL} AS \`from\`, DATE_FORMAT(r.heard_at, '%Y-%m-%d') AS day, COUNT(*) AS n,
            COUNT(r.snr) AS snr_n, SUM(r.snr) AS snr_sum, SUM(r.rssi) AS rssi_sum, MIN(r.heard_at) AS first, MAX(r.heard_at) AS last
       FROM mc_reception r JOIN mc_packet p ON p.id = r.packet_id
      WHERE r.heard_at >= (UTC_TIMESTAMP() - INTERVAL ${d} DAY) AND ${LINK_WHERE}
      GROUP BY station, \`from\`, day`,
  );
  const clean = rows.map((r) => ({ ...r, n: Number(r.n), snr_n: Number(r.snr_n), snr_sum: r.snr_sum === null ? null : Number(r.snr_sum), rssi_sum: Number(r.rssi_sum) }));
  return buildLinks(clean, await resolveRadios(clean.map((r) => r.from)), new Date().toISOString().slice(0, 10));
}

export interface LinkPoint { t: string; snr: number | null; rssi: number; n: number }

/** One link over time. `from` is a whole key or a relay hash, as listLinks returns it. */
export async function getLinkHistory(station: string, from: string, days: number): Promise<LinkPoint[]> {
  if (!/^[0-9a-f]{64}$/.test(station) || !/^([0-9a-f]{2}){1,3}$|^[0-9a-f]{64}$/.test(from)) return [];
  const d = Math.min(365, Math.max(1, Math.floor(days) || 30));
  // A whole key gathers every hash that can only mean this radio, the same rule the list uses.
  let hashes = [from];
  if (from.length === 64) {
    const cand = [2, 4, 6].map((n) => from.slice(0, n));
    const r = await resolveRadios(cand);
    hashes = cand.filter((h) => r.get(h)?.pubkey === from);
  }
  const via = hashes.length > 0 ? `(r.hops > 0 AND r.via_hash IN (${hashes.map(() => "?").join(",")}))` : "FALSE";
  const bucket = d <= 7 ? 3600 : d <= 31 ? 4 * 3600 : 86_400;
  const rows = await query<LinkPoint>(
    `SELECT MIN(r.heard_at) AS t, AVG(r.snr) AS snr, AVG(r.rssi) AS rssi, COUNT(*) AS n
       FROM mc_reception r JOIN mc_packet p ON p.id = r.packet_id
      WHERE r.observer_pubkey = ? AND r.heard_at >= (UTC_TIMESTAMP() - INTERVAL ${d} DAY) AND (${via} OR (r.hops = 0 AND p.sender_pubkey = ?))
      GROUP BY FLOOR(TIMESTAMPDIFF(SECOND, '2020-01-01', r.heard_at) / ${bucket}) ORDER BY t`,
    [station, ...hashes, from],
  );
  return rows.map((r) => ({ t: r.t, snr: r.snr === null ? null : Number(r.snr), rssi: Number(r.rssi), n: Number(r.n) }));
}
