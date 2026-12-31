// Reads a MeshCore station's own health report (meshcore/<region>/<key>/status). Pure, so every rule
// can be tested. Fields are picked by name; anything else in the report is ignored.

export interface StationStatus {
  pubkey: string;
  name: string | null;
  region: string | null;
  model: string | null;
  uptime_s: number | null;
  battery_mv: number | null;
  noise_floor_dbm: number | null;
  queue_len: number | null;
  /** Counters since the station started. */
  tx_air_s: number | null;
  rx_air_s: number | null;
  recv_errors: number | null;
}

export interface StationSample {
  battery_mv: number | null; noise_floor_dbm: number | null;
  tx_air_pct: number | null; rx_air_pct: number | null; error_delta: number | null;
}

/** A number in range, or null. Bounds also keep a bad report from overflowing its column. */
const num = (v: unknown, min: number, max: number): number | null =>
  (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);
const whole = (v: unknown, max = 4_000_000_000): number | null => { const n = num(v, 0, max); return n === null ? null : Math.floor(n); };
const text = (v: unknown, max: number): string | null =>
  (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) || null : null);

export const isStatusTopic = (topic: string): boolean => /^[^/]+\/[^/]+\/[^/]+\/status$/.test(topic);

/** Null when it is not an online station's report, or the key in the topic and the one inside disagree. */
export function readStatus(topic: string, env: Record<string, unknown>): StationStatus | null {
  if (!isStatusTopic(topic)) return null;
  const [, region, topicKey] = topic.split("/");
  const pubkey = String(topicKey).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(pubkey) || String(env.origin_id ?? pubkey).toLowerCase() !== pubkey) return null;
  // The broker sends "offline" for a station that dropped out; it carries no readings.
  if (env.status !== "online" || !env.stats || typeof env.stats !== "object" || Array.isArray(env.stats)) return null;
  const s = env.stats as Record<string, unknown>;
  const battery = whole(s.battery_mv, 100_000);
  return {
    pubkey, name: text(env.origin, 80), region: text(region, 16), model: text(env.model, 64),
    uptime_s: whole(s.uptime_secs),
    battery_mv: battery === 0 ? null : battery, // 0 means it has no battery to measure
    noise_floor_dbm: num(s.noise_floor, -200, -1),
    queue_len: whole(s.queue_len),
    tx_air_s: num(s.tx_air_secs, 0, 4e9), rx_air_s: num(s.rx_air_secs, 0, 4e9), recv_errors: whole(s.recv_errors),
  };
}

/** The history row for a report, given the one before it from the same station. */
export function stationSample(prev: StationStatus | null, cur: StationStatus): StationSample {
  const span = prev?.uptime_s != null && cur.uptime_s !== null ? cur.uptime_s - prev.uptime_s : 0;
  const delta = (k: "tx_air_s" | "rx_air_s" | "recv_errors"): number | null => {
    const a = prev?.[k], b = cur[k];
    return span > 0 && a != null && b !== null && b >= a ? b - a : null; // uptime went back: it restarted
  };
  const pct = (d: number | null) => (d === null ? null : Math.min(100, (d / span) * 100));
  return {
    battery_mv: cur.battery_mv, noise_floor_dbm: cur.noise_floor_dbm,
    tx_air_pct: pct(delta("tx_air_s")), rx_air_pct: pct(delta("rx_air_s")), error_delta: delta("recv_errors"),
  };
}
