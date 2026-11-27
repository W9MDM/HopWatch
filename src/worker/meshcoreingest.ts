import mqtt, { type MqttClient } from "mqtt";
import type { HopWatchConfig } from "../config/schema.ts";
import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { parseMeshcorePacket } from "../meshcore/parse.ts";

// Phase 2: native MeshCore MQTT subscriber. Connects to a configured broker, subscribes to the
// MeshCore topic tree, decodes the Dutch-MeshCore JSON envelope that wraps the raw MeshCore
// packet, parses the packet, and upserts into mc_node. For Phase 2 we only handle ADVERTs
// (which carry node identity); other payload types are counted and dropped. Other packet
// kinds (mc_packet / mc_reception rows) land in Phase 2b.
//
// Follows Rule 5 (processes talk only through the DB) and Rule 1 (settings in DB). The worker
// owns the connection and reconfigures on settings-rev change by stopping and re-opening.

interface IngestConfig {
  enabled?: boolean;
  broker_url?: string;
  topic_filter?: string;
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
let received = 0;
let ingested = 0;
let signatureInvalid = 0;
let parseErrors = 0;

interface DutchEnvelope {
  origin?: string;
  origin_id?: string;
  timestamp?: string | number;
  type?: string;
  raw?: string;   // hex
  data?: string;  // hex (Dutch 'raw' topic calls it 'data')
  SNR?: string | number;
  RSSI?: string | number;
}

/** Extract the hex packet from a Dutch-MeshCore envelope. Accepts either `raw` or `data`. */
function envelopeHex(env: DutchEnvelope): string | null {
  const h = (env.raw ?? env.data ?? "").toString();
  return /^[0-9a-fA-F]+$/.test(h) && h.length >= 4 && h.length % 2 === 0 ? h : null;
}

async function upsertFromAdvert(advert: ReturnType<typeof parseMeshcorePacket>["advert"]): Promise<void> {
  if (!advert) return;
  if (!advert.signature_valid) { signatureInvalid++; return; }
  const hasPos = advert.has_lat_lon && typeof advert.lat === "number" && typeof advert.lon === "number";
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
      (openedUrl || "mqtt").slice(0, 64),
      JSON.stringify(advert),
    ],
  );
  ingested++;
}

/** Process one MQTT message. Tolerates envelopes we do not understand (just counted). */
async function handleMessage(_topic: string, payload: Buffer): Promise<void> {
  received++;
  let env: DutchEnvelope;
  try {
    env = JSON.parse(payload.toString("utf8")) as DutchEnvelope;
  } catch {
    parseErrors++;
    return;
  }
  const hex = envelopeHex(env);
  if (!hex) return;
  let pkt: Buffer;
  try {
    pkt = Buffer.from(hex, "hex");
  } catch {
    parseErrors++;
    return;
  }
  try {
    const { advert } = parseMeshcorePacket(pkt);
    if (advert) await upsertFromAdvert(advert);
  } catch {
    parseErrors++;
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
  c.on("message", (topic, payload) => { void handleMessage(topic, payload); });
  client = c;
  openedUrl = brokerUrl;
  openedTopic = topicFilter;
  return `[worker] meshcore ingest subscribed to ${brokerUrl} ${topicFilter}`;
}

/** Stats snapshot for the admin UI. */
export function meshcoreIngestStats(): { connected: boolean; broker_url: string; topic_filter: string; received: number; ingested: number; signature_invalid: number; parse_errors: number } {
  return {
    connected: !!(client && client.connected),
    broker_url: openedUrl,
    topic_filter: openedTopic,
    received,
    ingested,
    signature_invalid: signatureInvalid,
    parse_errors: parseErrors,
  };
}
