// Read-only client for an OpenHop repeater's web API (https://docs.openhop.dev).
//
// OpenHop API tokens have no read-only scope: the same token could send adverts, change the radio or
// export the private key. So this file is the only place HopWatch talks to a repeater, it only ever
// issues GETs, and only to the two status paths below. Do not add a path that changes anything here;
// repeater control would be a transmit feature and belongs behind the armed TX rails (Rule 2).
export const OPENHOP_READ_PATHS = ["/api/stats", "/api/hardware_stats"] as const;
type ReadPath = (typeof OPENHOP_READ_PATHS)[number];

const MAX_REPLY_CHARS = 8_000_000;

export type OpenHopErrorKind = "auth" | "unreachable" | "bad_reply";

export class OpenHopError extends Error {
  readonly kind: OpenHopErrorKind;
  constructor(kind: OpenHopErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface OpenHopNeighbor {
  pubkey: string;
  name: string | null;
  kind: string | null;
  rssi: number | null;
  snr: number | null;
  advert_count: number | null;
  first_seen_ms: number | null;
  last_seen_ms: number | null;
}

/** What HopWatch keeps from a poll. Every field is picked by name: the reply also contains the
 * repeater's full configuration (MQTT logins, Wi-Fi and web settings), which must never be stored,
 * logged or returned (Rule 6). It also contains its exact location, which is left out on purpose. */
export interface OpenHopSnapshot {
  node_name: string | null;
  pubkey: string | null;
  version: string | null;
  radio_status: string | null;
  mode: string | null;
  service_uptime_s: number;
  system_uptime_s: number | null;
  noise_floor_dbm: number | null;
  rx_count: number | null;
  forwarded_count: number | null;
  dropped_count: number | null;
  crc_error_count: number | null;
  tx_airtime_ms: number | null;
  rx_airtime_ms: number | null;
  frequency_hz: number | null;
  bandwidth_hz: number | null;
  spreading_factor: number | null;
  coding_rate: number | null;
  tx_power_dbm: number | null;
  path_hash_bytes: number | null;
  cpu_pct: number | null;
  mem_pct: number | null;
  disk_pct: number | null;
  temp_c: number | null;
  /** Every node it has heard an advert from, relayed or not. */
  heard_total: number;
  /** Only the ones heard with no relay in between. */
  neighbors: OpenHopNeighbor[];
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const count = (v: unknown): number | null => { const n = num(v); return n !== null && n >= 0 ? Math.floor(n) : null; };
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
  return s === "" ? null : s;
};
const epochMs = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? Math.round(n * 1000) : null; };

/** `http://host:port` for a typed address, or null when it is not a plain http(s) address. A path,
 * query or embedded login is refused rather than silently dropped. */
export function normalizeBaseUrl(input: string): string | null {
  let s = String(input ?? "").trim();
  if (s === "") return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return null;
  return `${u.protocol}//${u.host}`;
}

/** CPU temperature: the Pi's own sensor when it is there, else the first one reported. */
function pickTemp(v: unknown): number | null {
  const t = obj(v);
  return num(t.cpu_thermal) ?? Object.values(t).map(num).find((n) => n !== null) ?? null;
}

/** Turn the two raw replies into a snapshot. `hardware` may be null: it needs psutil on the repeater. */
export function parseOpenHop(stats: unknown, hardware: unknown): OpenHopSnapshot {
  const s = obj(stats);
  const uptime = num(s.uptime_seconds);
  if (uptime === null || uptime < 0) throw new OpenHopError("bad_reply", "the reply was not an OpenHop status");
  const cfg = obj(s.config);
  const radio = obj(cfg.radio);
  const hw = obj(obj(hardware).data);
  const pubkey = text(s.public_key, 64)?.toLowerCase() ?? null;
  const own = pubkey && /^[0-9a-f]{64}$/.test(pubkey) ? pubkey : null;
  const hashMode = num(obj(cfg.mesh).path_hash_mode);

  const heard = Object.entries(obj(s.neighbors))
    .map(([k, v]) => [k.toLowerCase(), obj(v)] as const)
    .filter(([k]) => /^[0-9a-f]{64}$/.test(k) && k !== own);
  const neighbors = heard.filter(([, n]) => n.zero_hop === true).map(([k, n]): OpenHopNeighbor => ({
    pubkey: k,
    name: text(n.node_name, 80),
    kind: text(n.contact_type, 24) ?? (n.is_repeater === true ? "repeater" : null),
    // A radio that heard something always reports a negative RSSI; 0 means "no reading".
    rssi: (() => { const r = num(n.rssi); return r !== null && r < 0 && r > -200 ? Math.round(r) : null; })(),
    snr: (() => { const r = num(n.snr); return r !== null && Math.abs(r) <= 50 ? r : null; })(),
    advert_count: count(n.advert_count),
    first_seen_ms: epochMs(n.first_seen),
    last_seen_ms: epochMs(n.last_seen),
  }));

  return {
    node_name: text(cfg.node_name, 80),
    pubkey: own,
    version: text(s.version, 40),
    radio_status: text(s.radio_status, 24),
    mode: text(obj(cfg.repeater).mode, 24),
    service_uptime_s: uptime,
    system_uptime_s: num(obj(hw.system).uptime),
    noise_floor_dbm: (() => { const n = num(s.noise_floor_dbm); return n !== null && n < 0 ? n : null; })(),
    rx_count: count(s.rx_count),
    forwarded_count: count(s.forwarded_count),
    dropped_count: count(s.dropped_count),
    crc_error_count: count(s.crc_error_count),
    tx_airtime_ms: num(s.total_airtime_ms),
    rx_airtime_ms: num(s.total_rx_airtime_ms),
    frequency_hz: num(radio.frequency),
    bandwidth_hz: num(radio.bandwidth),
    spreading_factor: num(radio.spreading_factor),
    coding_rate: num(radio.coding_rate),
    tx_power_dbm: num(radio.tx_power),
    path_hash_bytes: hashMode !== null && hashMode >= 0 && hashMode <= 2 ? hashMode + 1 : null,
    cpu_pct: num(obj(hw.cpu).usage_percent),
    mem_pct: num(obj(hw.memory).usage_percent),
    disk_pct: num(obj(hw.disk).usage_percent),
    temp_c: pickTemp(hw.temperatures),
    heard_total: heard.length,
    neighbors,
  };
}

/** Plain words for a failed connection. Never includes the address or the token. */
function reason(e: unknown): string {
  const err = e as { name?: string; cause?: { code?: string } };
  const code = err?.cause?.code ?? "";
  if (err?.name === "TimeoutError" || /TIMEDOUT|TIMEOUT/.test(code)) return "no answer (timed out)";
  if (code === "ECONNREFUSED") return "connection refused (is OpenHop running?)";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "address not found";
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return "no route to it (is the VPN up?)";
  if (/CERT|SSL|TLS/.test(code)) return "the HTTPS certificate was not accepted";
  return code ? `connection failed (${code})` : "connection failed";
}

async function getJson(baseUrl: string, path: ReadPath, token: string, timeoutMs: number): Promise<unknown> {
  let res: Response;
  let body: string;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: "GET",
      headers: { "x-api-key": token, accept: "application/json" },
      redirect: "error", // a redirect would carry the token to another host
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = await res.text();
  } catch (e) {
    throw new OpenHopError("unreachable", reason(e));
  }
  if (res.status === 401 || res.status === 403) throw new OpenHopError("auth", "the API token was not accepted");
  if (!res.ok) throw new OpenHopError("bad_reply", `OpenHop answered with HTTP ${res.status}`);
  if (body.length > MAX_REPLY_CHARS) throw new OpenHopError("bad_reply", "the reply was too large");
  try { return JSON.parse(body); } catch { throw new OpenHopError("bad_reply", "the reply was not JSON"); }
}

/** Poll one repeater. Throws OpenHopError. A repeater without hardware stats still counts as up. */
export async function pollOpenHop(baseUrl: string, token: string, timeoutMs = 10_000): Promise<OpenHopSnapshot> {
  const stats = await getJson(baseUrl, "/api/stats", token, timeoutMs);
  const hardware = await getJson(baseUrl, "/api/hardware_stats", token, timeoutMs).catch(() => null);
  return parseOpenHop(stats, hardware);
}
