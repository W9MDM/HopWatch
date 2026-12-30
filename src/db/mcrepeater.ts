import { query } from "./client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { encryptSecret, decryptSecret } from "../lib/secrets.ts";
import type { OpenHopNeighbor, OpenHopSnapshot } from "../meshcore/openhop.ts";
import type { NextStatus, PrevStatus, RepeaterEventKind, RepeaterState } from "../meshcore/repeaterstate.ts";

// Attached MeshCore repeaters (docs/meshcore.md). The token is encrypted at rest and only ever
// decrypted by getRepeaterTargets/getRepeaterToken for the poll itself; every other reader reports
// has_token (Rule 6).

export interface RepeaterRow { id: string; name: string; base_url: string; enabled: boolean; has_token: boolean }
export interface RepeaterTarget { id: string; name: string; base_url: string; token: string }

const utcMs = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = Date.parse(`${s.replace(" ", "T")}Z`);
  return Number.isFinite(t) ? t : null;
};
const parseSnapshot = (v: unknown): OpenHopSnapshot | null => {
  if (!v) return null;
  try { return (typeof v === "string" ? JSON.parse(v) : v) as OpenHopSnapshot; } catch { return null; }
};

export async function listRepeaters(): Promise<RepeaterRow[]> {
  const rows = await query<{ id: string; name: string; base_url: string; enabled: number; has_token: number }>(
    `SELECT id, name, base_url, enabled, token_enc <> '' AS has_token FROM mc_repeater ORDER BY name`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, base_url: r.base_url, enabled: !!r.enabled, has_token: !!r.has_token }));
}

/** Enabled repeaters with their decrypted token, for the worker only. */
export async function getRepeaterTargets(): Promise<RepeaterTarget[]> {
  const rows = await query<{ id: string; name: string; base_url: string; token_enc: string }>(
    `SELECT id, name, base_url, token_enc FROM mc_repeater WHERE enabled=1 ORDER BY id`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, base_url: r.base_url, token: decryptSecret(r.token_enc, `MeshCore repeater "${r.id}" token`) }));
}

/** One repeater's stored address and token, so a test can reuse them. Never send this to a client. */
export async function getRepeaterToken(id: string): Promise<{ base_url: string; token: string } | null> {
  const [r] = await query<{ base_url: string; token_enc: string }>(`SELECT base_url, token_enc FROM mc_repeater WHERE id=?`, [id]);
  return r ? { base_url: r.base_url, token: decryptSecret(r.token_enc, `MeshCore repeater "${id}" token`) } : null;
}

/** Add or edit a repeater. `token` null keeps the stored one. */
export async function saveRepeater(r: { id: string; name: string; base_url: string; enabled: boolean; token: string | null }): Promise<void> {
  const now = toMysqlUtc(new Date());
  if (r.token === null) {
    await query(`UPDATE mc_repeater SET name=?, base_url=?, enabled=?, updated_at=? WHERE id=?`, [r.name, r.base_url, r.enabled ? 1 : 0, now, r.id]);
  } else {
    await query(
      `INSERT INTO mc_repeater (id, name, base_url, token_enc, enabled, updated_at) VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), base_url=VALUES(base_url), token_enc=VALUES(token_enc),
         enabled=VALUES(enabled), updated_at=VALUES(updated_at)`,
      [r.id, r.name, r.base_url, encryptSecret(r.token), r.enabled ? 1 : 0, now],
    );
  }
}

/** Remove a repeater and everything recorded about it. */
export async function deleteRepeater(id: string): Promise<void> {
  await query(`DELETE FROM mc_repeater WHERE id=?`, [id]);
  for (const t of ["mc_repeater_status", "mc_repeater_sample", "mc_repeater_neighbor", "mc_repeater_event"]) {
    await query(`DELETE FROM ${t} WHERE repeater_id=?`, [id]);
  }
}

export interface StoredStatus extends PrevStatus { lastPollMs: number | null }

export async function getRepeaterStatuses(): Promise<Map<string, StoredStatus>> {
  const rows = await query<{ repeater_id: string; state: RepeaterState; state_since: string; last_poll_at: string | null; last_ok_at: string | null; fail_count: number; snapshot: unknown }>(
    `SELECT repeater_id, state, state_since, last_poll_at, last_ok_at, fail_count, snapshot FROM mc_repeater_status`,
  );
  return new Map(rows.map((r) => [r.repeater_id, {
    state: r.state, stateSinceMs: utcMs(r.state_since) ?? 0, lastPollMs: utcMs(r.last_poll_at),
    lastOkMs: utcMs(r.last_ok_at), failCount: Number(r.fail_count), snapshot: parseSnapshot(r.snapshot),
  }]));
}

export interface RepeaterSample {
  noise_floor_dbm: number | null; tx_air_pct: number | null; rx_air_pct: number | null;
  rx_delta: number | null; rx_per_hour: number | null; forwarded_delta: number | null; dropped_delta: number | null; crc_error_delta: number | null;
  cpu_pct: number | null; mem_pct: number | null; disk_pct: number | null; temp_c: number | null; neighbor_count: number | null;
}

/** Store one poll. `snapshot` null (a failed poll) keeps the last good one, so the page can still say
 * what the repeater looked like when it was last heard from. */
export async function storeRepeaterPoll(
  id: string, nowMs: number, next: NextStatus, snapshot: OpenHopSnapshot | null, sample: RepeaterSample | null, alerted: boolean,
): Promise<void> {
  const now = toMysqlUtc(new Date(nowMs));
  // Neighbors have their own table; keep them out of the status row.
  const snap = snapshot ? JSON.stringify({ ...snapshot, neighbors: [] }) : null;
  await query(
    `INSERT INTO mc_repeater_status (repeater_id, state, state_since, last_poll_at, last_ok_at, fail_count, last_error, snapshot)
       VALUES (?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE state=VALUES(state), state_since=VALUES(state_since), last_poll_at=VALUES(last_poll_at),
       last_ok_at=VALUES(last_ok_at), fail_count=VALUES(fail_count), last_error=VALUES(last_error),
       snapshot=COALESCE(VALUES(snapshot), snapshot)`,
    [id, next.state, toMysqlUtc(new Date(next.stateSinceMs)), now, next.lastOkMs === null ? null : toMysqlUtc(new Date(next.lastOkMs)), next.failCount, next.error?.slice(0, 255) ?? null, snap],
  );
  for (const e of next.events) {
    await query(`INSERT INTO mc_repeater_event (repeater_id, at, kind, detail, alerted) VALUES (?,?,?,?,?)`, [id, now, e.kind, e.detail.slice(0, 255), alerted ? 1 : 0]);
  }
  if (sample) {
    await query(
      `INSERT INTO mc_repeater_sample
         (repeater_id, sampled_at, noise_floor_dbm, tx_air_pct, rx_air_pct, rx_delta, rx_per_hour, forwarded_delta, dropped_delta,
          crc_error_delta, cpu_pct, mem_pct, disk_pct, temp_c, neighbor_count)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, now, sample.noise_floor_dbm, sample.tx_air_pct, sample.rx_air_pct, sample.rx_delta, sample.rx_per_hour, sample.forwarded_delta, sample.dropped_delta,
       sample.crc_error_delta, sample.cpu_pct, sample.mem_pct, sample.disk_pct, sample.temp_c, sample.neighbor_count],
    );
  }
  if (snapshot) await replaceNeighbors(id, snapshot.neighbors);
}

async function replaceNeighbors(id: string, list: OpenHopNeighbor[]): Promise<void> {
  const top = [...list].sort((a, b) => (b.last_seen_ms ?? 0) - (a.last_seen_ms ?? 0)).slice(0, 300);
  const ts = (ms: number | null) => (ms === null ? null : toMysqlUtc(new Date(ms)));
  for (const n of top) {
    await query(
      `INSERT INTO mc_repeater_neighbor (repeater_id, pubkey, name, kind, rssi, snr, advert_count, first_seen, last_seen)
         VALUES (?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), kind=VALUES(kind), rssi=VALUES(rssi), snr=VALUES(snr),
         advert_count=VALUES(advert_count), first_seen=VALUES(first_seen), last_seen=VALUES(last_seen)`,
      [id, n.pubkey, n.name, n.kind, n.rssi, n.snr, n.advert_count, ts(n.first_seen_ms), ts(n.last_seen_ms)],
    );
  }
  // OpenHop drops a node once its adverts age out, and one that is now only heard relayed is no
  // longer a neighbor. Drop both here too.
  if (top.length === 0) { await query(`DELETE FROM mc_repeater_neighbor WHERE repeater_id=?`, [id]); return; }
  await query(`DELETE FROM mc_repeater_neighbor WHERE repeater_id=? AND pubkey NOT IN (${top.map(() => "?").join(",")})`, [id, ...top.map((n) => n.pubkey)]);
}

export interface RepeaterOverview {
  id: string; name: string; enabled: boolean; base_url: string;
  state: RepeaterState; state_since: string | null; last_poll_at: string | null; last_ok_at: string | null; last_error: string | null;
  snapshot: OpenHopSnapshot | null; neighbor_count: number;
  hour: { rx: number | null; forwarded: number | null; tx_air_pct: number | null; rx_air_pct: number | null };
}

/** Everything the repeater pages show. Callers strip the admin-only fields (publicRepeater). */
export async function getRepeaterOverview(id?: string): Promise<RepeaterOverview[]> {
  const rows = await query<Record<string, any>>(
    `SELECT r.id, r.name, r.enabled, r.base_url, s.state, s.state_since, s.last_poll_at, s.last_ok_at, s.last_error, s.snapshot,
            (SELECT COUNT(*) FROM mc_repeater_neighbor n WHERE n.repeater_id = r.id) AS neighbor_count
       FROM mc_repeater r LEFT JOIN mc_repeater_status s ON s.repeater_id = r.id
      ${id ? "WHERE r.id = ?" : ""} ORDER BY r.name`,
    id ? [id] : [],
  );
  if (rows.length === 0) return [];
  const hours = await query<{ repeater_id: string; rx: number | null; fwd: number | null; tx: number | null; rxa: number | null }>(
    `SELECT repeater_id, SUM(rx_delta) rx, SUM(forwarded_delta) fwd, AVG(tx_air_pct) tx, AVG(rx_air_pct) rxa
       FROM mc_repeater_sample WHERE sampled_at >= (UTC_TIMESTAMP() - INTERVAL 1 HOUR) GROUP BY repeater_id`,
  );
  const byId = new Map(hours.map((h) => [h.repeater_id, h]));
  const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  return rows.map((r) => {
    const h = byId.get(r.id);
    return {
      id: r.id, name: r.name, enabled: !!r.enabled, base_url: r.base_url,
      state: (r.state ?? "unknown") as RepeaterState, state_since: r.state_since ?? null, last_poll_at: r.last_poll_at ?? null,
      last_ok_at: r.last_ok_at ?? null, last_error: r.last_error ?? null, snapshot: parseSnapshot(r.snapshot), neighbor_count: Number(r.neighbor_count),
      hour: { rx: n(h?.rx), forwarded: n(h?.fwd), tx_air_pct: n(h?.tx), rx_air_pct: n(h?.rxa) },
    };
  });
}

/** What a visitor may see: health, not setup. The address, error text, software version and radio
 * configuration are for admins. */
export function publicRepeater(r: RepeaterOverview) {
  const s = r.snapshot;
  return {
    id: r.id, name: r.name, state: r.state, state_since: r.state_since, last_poll_at: r.last_poll_at, last_ok_at: r.last_ok_at,
    pubkey: s?.pubkey ?? null, node_name: s?.node_name ?? null,
    service_uptime_s: s?.service_uptime_s ?? null, system_uptime_s: s?.system_uptime_s ?? null,
    noise_floor_dbm: s?.noise_floor_dbm ?? null, temp_c: s?.temp_c ?? null,
    heard_total: s?.heard_total ?? null, neighbor_count: r.neighbor_count, last_hour: r.hour,
  };
}

/** An event as a visitor sees it: that checks failed, but not why (that describes our network). */
export function publicEvent(e: { at: string; kind: RepeaterEventKind; detail: string }) {
  return { at: e.at, kind: e.kind, detail: e.kind === "down" ? e.detail.split(":")[0]! : e.detail };
}

export interface SamplePoint { t: string; noise: number | null; tx: number | null; rx: number | null; packets: number | null; temp: number | null }

/** Chart points, averaged into buckets so a week does not ship ten thousand rows to the browser. */
export async function getRepeaterSamples(id: string, hours: number): Promise<SamplePoint[]> {
  const h = Math.min(24 * 90, Math.max(1, Math.floor(hours)));
  const bucket = Math.max(60, Math.round((h * 3600) / 400));
  return query<SamplePoint>(
    `SELECT MIN(sampled_at) AS t, AVG(noise_floor_dbm) AS noise, AVG(tx_air_pct) AS tx, AVG(rx_air_pct) AS rx,
            AVG(rx_per_hour) AS packets, AVG(temp_c) AS temp
       FROM mc_repeater_sample
      WHERE repeater_id = ? AND sampled_at >= (UTC_TIMESTAMP() - INTERVAL ${h} HOUR)
      GROUP BY FLOOR(TIMESTAMPDIFF(SECOND, '2020-01-01', sampled_at) / ${bucket}) ORDER BY t`,
    [id],
  );
}

export interface NeighborRow { pubkey: string; name: string | null; kind: string | null; rssi: number | null; snr: number | null; advert_count: number | null; first_seen: string | null; last_seen: string | null }
export async function getRepeaterNeighbors(id: string): Promise<NeighborRow[]> {
  return query<NeighborRow>(
    `SELECT pubkey, name, kind, rssi, snr, advert_count, first_seen, last_seen FROM mc_repeater_neighbor WHERE repeater_id=? ORDER BY last_seen DESC`, [id],
  );
}

export interface EventRow { id: number; at: string; kind: RepeaterEventKind; detail: string; alerted: number }
export async function getRepeaterEvents(id: string, limit = 50): Promise<EventRow[]> {
  return query<EventRow>(
    `SELECT id, at, kind, detail, alerted FROM mc_repeater_event WHERE repeater_id=? ORDER BY id DESC LIMIT ${Math.min(500, Math.max(1, Math.floor(limit)))}`, [id],
  );
}
