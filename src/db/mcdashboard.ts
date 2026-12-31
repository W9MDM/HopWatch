import type { HopWatchConfig } from "../config/schema.ts";
import { query } from "./client.ts";
import { getRepeaterOverview, publicEvent, publicRepeater } from "./mcrepeater.ts";
import { listReceptions } from "./mcpackets.ts";
import { cached } from "../lib/ttlcache.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { versionInfo } from "../lib/version.ts";
import { payloadName } from "../meshcore/reception.ts";
import type { RepeaterEventKind } from "../meshcore/repeaterstate.ts";
import {
  bucketStarts, perHour, type ChartKey, type DashData, type DashNewNodes, type DashNode, type DashRange, type DashScope, type DashSeries,
} from "../meshcore/dashboard.ts";

const LIST_ROWS = 40;
const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const isRepeater = (role: string | null) => role === "repeater";
/** CoreScope and MeshCore adverts name the same roles differently. */
const roleName = (r: string | null): string => (r === "chat" || r === "companion" ? "companion" : r === "room" || r === "room_server" ? "room server" : r ?? "unknown");
/** SQL for a row's bucket start in epoch seconds. Datetimes are stored in UTC (Rule 10). */
const bucketSql = (col: string, s: number) => `FLOOR(TIMESTAMPDIFF(SECOND, '1970-01-01', ${col}) / ${s}) * ${s}`;
const marks = (a: unknown[]) => a.map(() => "?").join(",");

interface FirstSeen { pubkey: string; first: string; name: string | null; role: string | null; sources: string | null }

/** Nodes first heard since `from`. For "ours" the time is when one of our stations heard the first
 * advert, never what the node's own clock said. */
async function firstHeard(scope: DashScope, from: string): Promise<FirstSeen[]> {
  if (scope === "ours") {
    return query<FirstSeen>(
      `SELECT x.pubkey, x.first, MAX(m.name) AS name, MAX(m.role) AS role, NULL AS sources
         FROM (SELECT sender_pubkey AS pubkey, MIN(first_heard_at) AS first FROM mc_packet
                WHERE sender_pubkey IS NOT NULL GROUP BY sender_pubkey HAVING first >= ?) x
         LEFT JOIN mc_node m ON m.pubkey = x.pubkey
        GROUP BY x.pubkey, x.first ORDER BY x.first DESC`, [from]);
  }
  // Rows from MQTT carry the node's own clock as first_seen, so they only count when nothing else has it.
  return query<FirstSeen>(
    `SELECT pubkey, COALESCE(MIN(CASE WHEN source <> 'mqtt' THEN first_seen END), MIN(first_seen)) AS first,
            MAX(name) AS name, MAX(role) AS role, GROUP_CONCAT(DISTINCT source_id ORDER BY source_id) AS sources
       FROM mc_node GROUP BY pubkey HAVING first >= ? AND first <= UTC_TIMESTAMP() ORDER BY first DESC`, [from]);
}

/** Which of our stations heard each node's adverts, and through how few relays. */
async function heardBy(pubkeys: string[], from: string, stationName: (k: string) => string): Promise<Map<string, { where: string; hops: number | null }>> {
  if (pubkeys.length === 0) return new Map();
  const rows = await query<{ pubkey: string; station: string; hops: number | null }>(
    `SELECT p.sender_pubkey AS pubkey, r.observer_pubkey AS station, MIN(r.hops) AS hops
       FROM mc_packet p JOIN mc_reception r ON r.packet_id = p.id
      WHERE p.sender_pubkey IN (${marks(pubkeys)}) AND p.last_heard_at >= ? GROUP BY p.sender_pubkey, r.observer_pubkey`, [...pubkeys, from]);
  const out = new Map<string, { where: string; hops: number | null }>();
  for (const k of pubkeys) {
    const mine = rows.filter((r) => r.pubkey === k);
    const hops = mine.flatMap((r) => (r.hops === null ? [] : [Number(r.hops)]));
    out.set(k, { where: mine.map((r) => stationName(r.station)).sort().join(", "), hops: hops.length > 0 ? Math.min(...hops) : null });
  }
  return out;
}

async function build(cfg: HopWatchConfig, range: DashRange, scope: DashScope): Promise<DashData> {
  const nowMs = Date.now();
  const t = bucketStarts(nowMs, range);
  const b = range.bucket_s;
  const from = toMysqlUtc(new Date(t[0]! * 1000));
  const mc = cfg.meshcore;

  const [overview, heardRows, sampleRows, stationRows, observers, statuses, types, [totals], [known], fresh, latest, events] = await Promise.all([
    getRepeaterOverview(),
    query<{ k: string; b: number; n: number; direct: number }>(
      `SELECT observer_pubkey AS k, ${bucketSql("heard_at", b)} AS b, COUNT(*) AS n, COALESCE(SUM(hops = 0), 0) AS direct
         FROM mc_reception WHERE heard_at >= ? GROUP BY k, b`, [from]),
    query<Record<string, any>>(
      `SELECT repeater_id AS id, ${bucketSql("sampled_at", b)} AS b, SUM(rx_delta) AS heard, SUM(forwarded_delta) AS repeated, SUM(dropped_delta) AS dropped,
              SUM(crc_error_delta) AS bad, AVG(noise_floor_dbm) AS noise, AVG(tx_air_pct) AS tx, AVG(rx_air_pct) AS rx, COUNT(tx_air_pct) AS air_n, AVG(temp_c) AS temp
         FROM mc_repeater_sample WHERE sampled_at >= ? GROUP BY id, b`, [from]),
    query<Record<string, any>>(
      `SELECT pubkey AS k, ${bucketSql("sampled_at", b)} AS b, SUM(error_delta) AS bad, AVG(noise_floor_dbm) AS noise, AVG(tx_air_pct) AS tx, AVG(rx_air_pct) AS rx
         FROM mc_station_sample WHERE sampled_at >= ? GROUP BY k, b`, [from]),
    query<{ pubkey: string; name: string | null; first_heard_at: string; last_heard_at: string }>(`SELECT pubkey, name, first_heard_at, last_heard_at FROM mc_observer ORDER BY first_heard_at, pubkey`),
    query<{ pubkey: string; name: string | null; model: string | null; reported_at: string; uptime_s: number | null; battery_mv: number | null; noise_floor_dbm: number | null }>(
      `SELECT pubkey, name, model, reported_at, uptime_s, battery_mv, noise_floor_dbm FROM mc_station_status ORDER BY pubkey`),
    query<{ payload_type: number; n: number }>(`SELECT payload_type, COUNT(*) AS n FROM mc_packet WHERE last_heard_at >= ? GROUP BY payload_type ORDER BY n DESC`, [from]),
    query<{ packets: number; nodes: number }>(`SELECT COUNT(*) AS packets, COUNT(DISTINCT sender_pubkey) AS nodes FROM mc_packet WHERE last_heard_at >= ?`, [from]),
    query<{ total: number; repeaters: number | null }>(
      `SELECT COUNT(*) AS total, SUM(role = 'repeater') AS repeaters FROM (SELECT pubkey, MAX(role) AS role FROM mc_node WHERE last_heard >= ? GROUP BY pubkey) x`, [from]),
    firstHeard(scope, from),
    listReceptions(30),
    query<{ id: number; repeater_id: string; at: string; kind: RepeaterEventKind; detail: string }>(
      `SELECT id, repeater_id, at, kind, detail FROM mc_repeater_event WHERE at >= ? ORDER BY id DESC LIMIT 30`, [from]),
  ]);

  // An attached repeater and the station it reports as over MQTT are one radio: same key, one color.
  const enabled = overview.filter((r) => r.enabled);
  const keyOf = (r: (typeof enabled)[number]) => r.snapshot?.pubkey ?? r.id;
  const label = new Map<string, string>();
  for (const r of enabled) label.set(keyOf(r), r.name);
  for (const o of [...observers, ...statuses]) if (!label.has(o.pubkey)) label.set(o.pubkey, o.name ?? o.pubkey.slice(0, 8));
  const nameOf = (k: string) => label.get(k) ?? k.slice(0, 8);

  const at = new Map(t.map((s, i) => [s, i]));
  const series = (key: string, rows: { b: number | string; v: number | null }[], fill: (i: number) => number | null = () => null): DashSeries => {
    const v = t.map((_, i) => fill(i));
    for (const r of rows) { const i = at.get(Number(r.b)); if (i !== undefined) v[i] = r.v; }
    return { key, label: nameOf(key), v };
  };
  const rate = (x: unknown, bucket: unknown) => { const c = n(x); return c === null ? null : perHour(c, Number(bucket), b, nowMs); };
  const some = (s: DashSeries[]) => s.filter((x) => x.v.some((v) => v !== null));

  const own = enabled.map((r) => ({ r, key: keyOf(r), rows: sampleRows.filter((s) => s.id === r.id) }));
  // A repeater HopWatch polls itself is not charted a second time from its MQTT report.
  const polled = new Set(own.map((o) => o.key));
  const others = [...new Set(stationRows.map((s) => String(s.k)))].filter((k) => !polled.has(k)).sort();
  const fromSamples = (col: string, hourly: boolean): DashSeries[] => {
    const pick = (rows: Record<string, any>[]) => rows.map((x) => ({ b: x.b, v: hourly ? rate(x[col], x.b) : n(x[col]) }));
    return some([...own.map((o) => series(o.key, pick(o.rows))), ...others.map((k) => series(k, pick(stationRows.filter((s) => s.k === k && col in s))))]);
  };
  const charts: Record<ChartKey, DashSeries[]> = {
    // No packets is a real zero, but only once the station existed.
    heard: some(observers.filter((o) => heardRows.some((h) => h.k === o.pubkey)).map((o) => {
      const since = Date.parse(`${o.first_heard_at.replace(" ", "T")}Z`) / 1000;
      return series(o.pubkey, heardRows.filter((h) => h.k === o.pubkey).map((h) => ({ b: h.b, v: rate(h.n, h.b) })), (i) => (t[i]! + b > since ? perHour(0, t[i]!, b, nowMs) : null));
    })),
    repeated: fromSamples("repeated", true), noise: fromSamples("noise", false), bad: fromSamples("bad", true),
    tx: fromSamples("tx", false), rx: fromSamples("rx", false), temp: fromSamples("temp", false),
  };

  const newRep = fresh.filter((f) => isRepeater(f.role)), newOther = fresh.filter((f) => !isRepeater(f.role));
  const shown = [...newRep.slice(0, LIST_ROWS), ...newOther.slice(0, LIST_ROWS)];
  const ours = scope === "ours" ? await heardBy(shown.map((f) => f.pubkey), from, nameOf) : null;
  const sourceName = new Map(mc.corescope.sources.map((s) => [s.id, s.name || s.id]));
  const toNode = (f: FirstSeen): DashNode => ({
    pubkey: f.pubkey, name: f.name, role: roleName(f.role), first: f.first,
    where: ours?.get(f.pubkey)?.where ?? [...new Set((f.sources ?? "").split(",").map((s) => sourceName.get(s) ?? "our stations"))].join(", "),
    hops: ours?.get(f.pubkey)?.hops ?? null,
  });
  const list = (rows: FirstSeen[]): DashNewNodes => ({ total: rows.length, rows: rows.slice(0, LIST_ROWS).map(toNode) });

  const sum = (rows: Record<string, any>[], col: string) => { const v = rows.flatMap((x) => (x[col] === null ? [] : [Number(x[col])])); return v.length > 0 ? v.reduce((a, c) => a + c, 0) : null; };
  const mean = (rows: Record<string, any>[], col: string) => { // weighted by checks, so a half-empty bucket does not count as a full one
    const ok = rows.filter((x) => x[col] !== null && Number(x.air_n) > 0); const w = ok.reduce((a, x) => a + Number(x.air_n), 0);
    return w > 0 ? ok.reduce((a, x) => a + Number(x[col]) * Number(x.air_n), 0) / w : null;
  };
  const stationKeys = [...new Set([...observers.map((o) => o.pubkey), ...statuses.map((s) => s.pubkey)])];
  const repeaterName = new Map(enabled.map((r) => [r.id, r.name]));

  return {
    build: versionInfo().version, generated_ms: nowMs, hours: range.hours, scope, saving: mc.ingest.enabled && mc.ingest.store_packets,
    t, entities: [...label].map(([key, l]) => ({ key, label: l })), charts,
    types: types.map((x) => ({ name: payloadName(x.payload_type), n: Number(x.n) })),
    totals: {
      packets: Number(totals?.packets ?? 0), copies: heardRows.reduce((a, r) => a + Number(r.n), 0), nodes_heard: Number(totals?.nodes ?? 0),
      known_nodes: Number(known?.total ?? 0), known_repeaters: Number(known?.repeaters ?? 0),
    },
    new_repeaters: list(newRep), new_nodes: list(newOther),
    repeaters: own.map(({ r, key, rows }) => {
      const p = publicRepeater(r); // the address, errors, version and radio setup never reach this page
      const up = r.state === "up";
      return {
        id: p.id, key, name: p.name, state: p.state, last_ok_at: p.last_ok_at, uptime_s: up ? p.system_uptime_s ?? p.service_uptime_s : null,
        noise: up ? p.noise_floor_dbm : null, neighbors: p.neighbor_count, temp: up ? p.temp_c : null,
        cpu: up ? r.snapshot?.cpu_pct ?? null : null, mem: up ? r.snapshot?.mem_pct ?? null : null, disk: up ? r.snapshot?.disk_pct ?? null : null,
        heard: sum(rows, "heard"), repeated: sum(rows, "repeated"), dropped: sum(rows, "dropped"), bad: sum(rows, "bad"), tx: mean(rows, "tx"), rx: mean(rows, "rx"),
      };
    }),
    stations: stationKeys.map((k) => {
      const o = observers.find((x) => x.pubkey === k), s = statuses.find((x) => x.pubkey === k), rows = heardRows.filter((h) => h.k === k);
      return {
        key: k, name: nameOf(k), last_heard_at: o?.last_heard_at ?? null, copies: rows.reduce((a, r) => a + Number(r.n), 0), direct: rows.reduce((a, r) => a + Number(r.direct), 0),
        reported_at: s?.reported_at ?? null, model: s?.model ?? null, uptime_s: n(s?.uptime_s), battery_mv: n(s?.battery_mv), noise: n(s?.noise_floor_dbm),
      };
    }),
    receptions: latest.map((r) => ({
      id: r.id, at: r.heard_at, type: payloadName(r.payload_type), from: r.sender_name ?? r.sender_pubkey?.slice(0, 8) ?? null,
      via: r.via_name ?? (r.via_hash || null), station: nameOf(r.observer_pubkey), snr: n(r.snr), hops: n(r.hops),
    })),
    events: events.filter((e) => repeaterName.has(e.repeater_id)).map((e) => ({ id: e.id, repeater: repeaterName.get(e.repeater_id)!, ...publicEvent(e) })),
  };
}

/** Everything the MeshCore dashboard shows. Cached for 15 s, so several screens cost one query set. */
export function getMcDashboard(cfg: HopWatchConfig, range: DashRange, scope: DashScope): Promise<DashData> {
  return cached(`mcdash:${range.hours}:${scope}`, 15_000, () => build(cfg, range, scope));
}
