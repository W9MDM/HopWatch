import mqtt, { type MqttClient } from "mqtt";
import type { HopWatchConfig } from "../config/schema.ts";
import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { isPlausibleLatLon } from "../lib/geo.ts";
import type { ParsedAdvert } from "../meshcore/parse.ts";
import { readMessage } from "../meshcore/reception.ts";
import { storeReception } from "../db/mcpackets.ts";
import { identityPubkeyHex } from "../meshcore/identity.ts";
import { isStatusTopic, readStatus, stationSample, type StationStatus } from "../meshcore/stationstatus.ts";
import { storeStationStatus } from "../db/mcstation.ts";

// Native MeshCore MQTT subscriber. Connects to a configured broker, subscribes to the MeshCore topic
// tree and reads the JSON envelope around each raw packet (src/meshcore/reception.ts). Adverts update
// mc_node; every packet a station heard over the air is stored in mc_packet / mc_reception.
//
// Follows Rule 5 (processes talk only through the DB) and Rule 1 (settings in DB). The worker
// owns the connection and reconfigures on settings-rev change by stopping and re-opening.

interface IngestConfig {
  enabled?: boolean;
  broker_url?: string;
  topic_filter?: string;
  store_packets?: boolean;
}

function ingestCfg(cfg: HopWatchConfig): IngestConfig | null {
  const mc = (cfg as unknown as { meshcore?: { enabled?: boolean; ingest?: IngestConfig } }).meshcore;
  if (!mc?.enabled) return null;
  return mc.ingest ?? null;
}

// Module state. The client is kept across ticks so we do not reconnect every 60s. A config
// change (broker_url / topic_filter) tears down and rebuilds.
let client: MqttClient | null = null;
let openedUrl = "";
let openedTopic = "";
let brokerSlug = "mqtt";
let selfPubkey: string | null = null; // our own ingest-identity pubkey, used to drop self-echoes
let received = 0;
let ingested = 0;
let signatureInvalid = 0;
let parseErrors = 0;
let selfEchoes = 0;
let stored = 0;
let storeErrors = 0;
let lastStoreErrorLog = 0;
let storePackets = true; // refreshed from settings on every reconcile

/** Compact slug for an MQTT broker URL. Uses the hostname (plus a non-default port suffix) so the
 *  source_id tag stays readable and fits the VARCHAR(64) column without the schema noise. */
function brokerSlugFor(url: string): string {
  try {
    const u = new URL(url);
    const host = (u.hostname || "mqtt").toLowerCase();
    const defaultPort = u.protocol === "mqtts:" || u.protocol === "wss:" ? "8883" : "1883";
    const portTag = u.port && u.port !== defaultPort ? `-${u.port}` : "";
    return `${host}${portTag}`.slice(0, 64);
  } catch {
    return "mqtt";
  }
}

async function upsertFromAdvert(advert: ParsedAdvert): Promise<void> {
  if (!advert.signature_valid) { signatureInvalid++; return; }
  // Drop our own ingest-identity advert bouncing back off the local broker. Writing a self-echo row
  // would clutter the map and show up as a bogus MeshCore source toggle (seen as "mqtt://..." in
  // v0.3.2). The announce publisher already keeps its own audit in mc_announce_log; we do not need
  // a redundant mc_node row for the HopWatch ingest.
  if (selfPubkey && advert.pubkey === selfPubkey) { selfEchoes++; return; }
  const hasPos = advert.has_lat_lon && isPlausibleLatLon(advert.lat, advert.lon);
  await query(
    `INSERT INTO mc_node
       (pubkey, name, role, lat, lon, position_source, first_seen, last_heard, source, source_id,
        advert_count, region, battery_mv, temperature_c, raw_json)
     VALUES (?,?,?,?,?,?,?,?,'mqtt',?,0,NULL,NULL,NULL,?)
     ON DUPLICATE KEY UPDATE
       name=COALESCE(VALUES(name), name),
       role=COALESCE(VALUES(role), role),
       lat=COALESCE(VALUES(lat), lat),
       lon=COALESCE(VALUES(lon), lon),
       position_source=COALESCE(VALUES(position_source), position_source),
       last_heard=GREATEST(last_heard, VALUES(last_heard)),
       advert_count = advert_count + 1,
       raw_json=VALUES(raw_json)`,
    [
      advert.pubkey,
      advert.name,
      // MeshCore node_type low nibble: 1 chat, 2 repeater, 3 room_server, 4 sensor.
      advert.node_type === 2 ? "repeater" : advert.node_type === 3 ? "room_server" : advert.node_type === 4 ? "sensor" : "chat",
      hasPos ? advert.lat : null,
      hasPos ? advert.lon : null,
      hasPos ? "reported" : null,
      toMysqlUtc(new Date(advert.timestamp_sec * 1000)),
      toMysqlUtc(new Date()),
      brokerSlug,
      JSON.stringify(advert),
    ],
  );
  ingested++;
}

/** One line a minute at most: a database outage would otherwise log every message. */
function logStoreError(e: unknown): void {
  storeErrors++;
  if (Date.now() - lastStoreErrorLog <= 60_000) return;
  lastStoreErrorLog = Date.now();
  console.error(`[worker] meshcore ingest failed to store a message (${storeErrors} so far): ${(e as Error).message}`);
}

// Last stored report per station, for the change between two. Lost on a restart, which only costs one gap.
const lastStatus = new Map<string, { atMs: number; status: StationStatus }>();
const STATUS_MIN_GAP_MS = 30_000;
const MAX_STATIONS = 1000; // anyone who can publish can make up a key, so the map has to be bounded

async function handleStatus(topic: string, env: Record<string, unknown>): Promise<void> {
  const s = readStatus(topic, env);
  if (!s) return;
  const now = Date.now();
  const last = lastStatus.get(s.pubkey) ?? null;
  if (last ? now - last.atMs < STATUS_MIN_GAP_MS : lastStatus.size >= MAX_STATIONS) return;
  lastStatus.set(s.pubkey, { atMs: now, status: s });
  await storeStationStatus(s, stationSample(last?.status ?? null, s), now);
}

/** Process one MQTT message. Tolerates envelopes we do not understand (just counted). */
async function handleMessage(topic: string, payload: Buffer, retained: boolean): Promise<void> {
  received++;
  let env: Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(payload.toString("utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) return;
    env = v as Record<string, unknown>;
  } catch {
    parseErrors++;
    return;
  }
  if (isStatusTopic(topic)) {
    // The broker replays each station's last report when we connect, however old it is. Storing that
    // would make a station that has been off for a week look alive.
    if (retained) return;
    try { await handleStatus(topic, env); } catch (e) { logStoreError(e); }
    return;
  }
  const m = readMessage(topic, env, Date.now());
  if (!m.ok && m.reason === "bad_packet") parseErrors++;
  try {
    if (m.advert) await upsertFromAdvert(m.advert);
    if (m.ok && storePackets && await storeReception(m.rx)) stored++;
  } catch (e) {
    logStoreError(e);
  }
}

/** Teardown any existing subscription. Safe to call repeatedly. */
async function close(): Promise<void> {
  if (!client) return;
  try { client.end(true); } catch { /* ignore */ }
  client = null;
  openedUrl = "";
  openedTopic = "";
}

/**
 * Called from the worker loop. Idempotent: if the subscriber is already connected to the right
 * broker with the right topic filter, this is a no-op. Returns a stats line the loop can log.
 */
export async function reconcileMeshcoreIngest(cfg: HopWatchConfig): Promise<string | null> {
  const ing = ingestCfg(cfg);
  if (!ing?.enabled) { if (client) await close(); return null; }
  storePackets = ing.store_packets !== false;
  const brokerUrl = String(ing.broker_url || "mqtt://127.0.0.1:1883");
  const topicFilter = String(ing.topic_filter || "meshcore/#");

  // Already connected to the right place? Nothing to do.
  if (client && client.connected && openedUrl === brokerUrl && openedTopic === topicFilter) return null;
  await close();

  const c = mqtt.connect(brokerUrl, { reconnectPeriod: 5000, connectTimeout: 10_000 });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { reject(new Error("meshcore ingest connect timeout")); try { c.end(true); } catch { /* ignore */ } }, 10_000);
    c.once("connect", () => {
      clearTimeout(timeout);
      c.subscribe(topicFilter, { qos: 0 }, (err) => {
        if (err) reject(err); else resolve();
      });
    });
    c.once("error", (e) => { clearTimeout(timeout); reject(e); });
  });
  c.on("message", (topic, payload, packet) => { void handleMessage(topic, payload, packet.retain); });
  client = c;
  openedUrl = brokerUrl;
  openedTopic = topicFilter;
  brokerSlug = brokerSlugFor(brokerUrl);
  // Cache our own ingest pubkey once per reconnect so handleMessage can drop self-echoes without a
  // DB round trip per packet. Missing identity (never generated) is fine; the check stays off.
  try { selfPubkey = (await identityPubkeyHex())?.pubkey?.toLowerCase() ?? null; } catch { selfPubkey = null; }
  return `[worker] meshcore ingest subscribed to ${brokerUrl} ${topicFilter} (source_id=${brokerSlug})`;
}

/** Stats snapshot for the admin UI. */
export function meshcoreIngestStats(): { connected: boolean; broker_url: string; topic_filter: string; received: number; ingested: number; signature_invalid: number; parse_errors: number; self_echoes: number; stored: number } {
  return {
    connected: !!(client && client.connected),
    broker_url: openedUrl,
    topic_filter: openedTopic,
    received,
    ingested,
    signature_invalid: signatureInvalid,
    parse_errors: parseErrors,
    self_echoes: selfEchoes,
    stored,
  };
}
