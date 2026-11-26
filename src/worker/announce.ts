import mqtt, { type MqttClient } from "mqtt";
import type { HopWatchConfig } from "../config/schema.ts";
import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import { ensureIdentity } from "../meshcore/identity.ts";
import { buildAdvertPayload, wrapFloodAdvertPacket, NODE_TYPE_REPEATER } from "../meshcore/advert.ts";

// Phase 3: HopWatch Ingest MeshCore announce. Composes a signed FLOOD ADVERT and publishes the
// raw bytes to the configured broker on a configurable topic. Honors Rule 2: no-op unless
// meshcore.enabled AND meshcore.announce.enabled AND meshcore.announce.armed. Supports a
// dry_run mode that runs the full pipeline but does not publish (logs the intended send only).

// mqtt.js client reused across ticks so we don't reconnect every 5 minutes. A failed connect
// is retried on the next tick; mqtt.js's own reconnect will carry a healthy client across
// transient network blips without our help.
let client: MqttClient | null = null;
let connectedUrl: string = "";
let lastSentAtMs = 0;

interface AnnounceConfig {
  enabled?: boolean;
  armed?: boolean;
  dry_run?: boolean;
  name?: string;
  lat?: number;
  lon?: number;
  interval_seconds?: number;
  broker_url?: string;
  topic?: string;
  iata?: string;
}

function announceCfg(cfg: HopWatchConfig): AnnounceConfig | null {
  const mc = (cfg as unknown as { meshcore?: { enabled?: boolean; announce?: AnnounceConfig } }).meshcore;
  if (!mc?.enabled) return null;
  return mc.announce ?? null;
}

async function logAttempt(brokerUrl: string, topic: string, bytes: number, outcome: "sent" | "dry_run" | "error", err?: string): Promise<void> {
  await query(
    `INSERT INTO mc_announce_log (sent_at, broker_url, topic, packet_bytes, dry_run, outcome, error_message)
     VALUES (?,?,?,?,?,?,?)`,
    [toMysqlUtc(new Date()), brokerUrl, topic, bytes, outcome === "dry_run" ? 1 : 0, outcome, err ?? null],
  );
}

function ensureConnected(url: string): Promise<MqttClient> {
  if (client && connectedUrl === url && client.connected) return Promise.resolve(client);
  if (client && connectedUrl !== url) {
    try { client.end(true); } catch { /* ignore */ }
    client = null;
  }
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(url, { reconnectPeriod: 5000, connectTimeout: 10_000 });
    const timeout = setTimeout(() => { reject(new Error(`announce: mqtt connect timeout for ${url}`)); try { c.end(true); } catch { /* ignore */ } }, 10_000);
    c.once("connect", () => { clearTimeout(timeout); client = c; connectedUrl = url; resolve(c); });
    c.once("error", (e) => { clearTimeout(timeout); reject(e); });
  });
}

/**
 * Publish one announce if due. Returns the number of adverts sent (0 or 1). Safe in a
 * guardedInterval: honors interval_seconds internally so attaching to a 60s loop does not cause
 * every tick to publish.
 */
export async function maybeAnnounceMeshcore(cfg: HopWatchConfig): Promise<number> {
  const ann = announceCfg(cfg);
  if (!ann?.enabled) return 0;
  const interval = Math.max(60, Number(ann.interval_seconds ?? 300));
  const now = Date.now();
  if (lastSentAtMs > 0 && (now - lastSentAtMs) / 1000 < interval) return 0;

  const name = String(ann.name ?? "HopWatch Ingest").slice(0, 32);
  const lat = typeof ann.lat === "number" ? ann.lat : undefined;
  const lon = typeof ann.lon === "number" ? ann.lon : undefined;
  const brokerUrl = String(ann.broker_url ?? "mqtt://127.0.0.1:1883");
  const iata = String(ann.iata ?? "VPZ").toUpperCase();
  const dryRun = ann.armed !== true; // not armed -> always dry run, regardless of dry_run flag
  const effectiveDryRun = dryRun || ann.dry_run === true;

  let bytes = 0;
  let topic = "";
  try {
    const id = await ensureIdentity();
    const pubHex = id.pubkey.toString("hex").toUpperCase();
    // Per-pubkey topic matches what MeshCore observers (Dutch-MeshCore MQTT gateway etc.)
    // and CoreScope's ingestor expect. An operator-supplied explicit `topic` still wins.
    topic = String(ann.topic || `meshcore/${iata}/${pubHex}/packets`);
    const payload = buildAdvertPayload(id, { name, lat, lon, nodeType: NODE_TYPE_REPEATER });
    const packet = wrapFloodAdvertPacket(payload);
    bytes = packet.length;
    // Dutch-MeshCore MQTT envelope: observer-added metadata around the raw packet bytes.
    // SNR/RSSI/score are 0 for a self-announce (we did not receive it over the air). Fields are
    // JSON strings as per the Dutch MQTT_IMPLEMENTATION.md so a strictly-typed consumer accepts
    // them; direction "tx" marks a self-transmit versus a received observation.
    const envelope = {
      origin: name,
      origin_id: pubHex,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: "PACKET",
      direction: "tx",
      SNR: "0",
      RSSI: "0",
      score: "1000",
      path: [] as string[],
      raw: packet.toString("hex").toUpperCase(),
      len: String(packet.length),
    };
    const envelopeBytes = Buffer.from(JSON.stringify(envelope), "utf8");
    if (effectiveDryRun) {
      await logAttempt(brokerUrl, topic, bytes, "dry_run");
      lastSentAtMs = now;
      console.log(`[worker] meshcore announce DRY RUN packet=${bytes}B envelope=${envelopeBytes.length}B to ${brokerUrl} ${topic}`);
      return 1;
    }
    const c = await ensureConnected(brokerUrl);
    await new Promise<void>((resolve, reject) => {
      c.publish(topic, envelopeBytes, { qos: 0, retain: false }, (err) => (err ? reject(err) : resolve()));
    });
    await logAttempt(brokerUrl, topic, bytes, "sent");
    lastSentAtMs = now;
    console.log(`[worker] meshcore announce SENT packet=${bytes}B envelope=${envelopeBytes.length}B to ${brokerUrl} ${topic}`);
    return 1;
  } catch (e) {
    const msg = (e as Error).message;
    try { await logAttempt(brokerUrl, topic, bytes, "error", msg); } catch { /* ignore log failure */ }
    console.log(`[worker] meshcore announce FAILED: ${msg}`);
    return 0;
  }
}

/** Force one announce right now (admin "test" button). Respects dry_run but bypasses interval. */
export async function announceMeshcoreNow(cfg: HopWatchConfig): Promise<{ bytes: number; topic: string; outcome: "sent" | "dry_run" | "error"; error?: string }> {
  lastSentAtMs = 0;
  const before = Date.now();
  const n = await maybeAnnounceMeshcore(cfg);
  if (n === 0) return { bytes: 0, topic: "", outcome: "error", error: "announce not enabled or publish failed" };
  // Pull the most recent log row to confirm what happened.
  const rows = await query<{ packet_bytes: number; topic: string; outcome: "sent" | "dry_run" | "error"; error_message: string | null }>(
    `SELECT packet_bytes, topic, outcome, error_message FROM mc_announce_log
     WHERE sent_at >= ? ORDER BY id DESC LIMIT 1`,
    [toMysqlUtc(new Date(before - 1000))],
  );
  const r = rows[0];
  return {
    bytes: Number(r?.packet_bytes ?? 0),
    topic: String(r?.topic ?? ""),
    outcome: (r?.outcome ?? "error") as "sent" | "dry_run" | "error",
    ...(r?.error_message ? { error: r.error_message } : {}),
  };
}

/** Clean shutdown. Called from the worker's SIGTERM handler. */
export async function closeAnnounceTransport(): Promise<void> {
  if (!client) return;
  try { client.end(true); } catch { /* ignore */ }
  client = null;
  connectedUrl = "";
}
