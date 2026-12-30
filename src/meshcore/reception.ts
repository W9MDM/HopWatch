import { createHash } from "node:crypto";
import { PAYLOAD_TYPE_ADVERT, parseAdvertPayload, stripPacketWrapper, type ParsedAdvert } from "./parse.ts";

// Turns one message from a MeshCore MQTT feed into "this station heard this packet, this well", or a
// reason it is not that. Pure, so every rule can be tested.

const PAYLOAD_TYPE_TRACE = 0x09;

export const PAYLOAD_NAMES: Record<number, string> = {
  0: "Request", 1: "Response", 2: "Direct message", 3: "Ack", 4: "Advert", 5: "Channel message", 6: "Channel data",
  7: "Anonymous request", 8: "Path", 9: "Trace", 10: "Multipart", 11: "Control", 15: "Custom",
};
export const payloadName = (t: number): string => PAYLOAD_NAMES[t] ?? `Type ${t}`;

export interface McReception {
  observer: string;
  observer_name: string | null;
  region: string | null;
  heard_ms: number;
  rssi: number;
  snr: number | null;
  hash: string;
  payload_type: number;
  payload_bytes: number;
  route_type: number;
  /** Relays it passed through before this station heard it. Null when the packet does not say. */
  hops: number | null;
  /** Start of the public key of the relay whose signal was measured, or "" when it came straight from
   * the sender or cannot be known. */
  via_hash: string;
  path: string;
  path_hash_size: number;
  /** Known for adverts only, and only when the signature checks out. */
  sender: string | null;
}

export type SkipReason = "not_packet" | "not_heard" | "bad_observer" | "bad_packet";
export type McMessage = { ok: true; rx: McReception; advert: ParsedAdvert | null } | { ok: false; reason: SkipReason; advert: ParsedAdvert | null };

/** MeshCore's packet hash: first 8 bytes of SHA-256 over the payload type and payload. A TRACE also
 * covers path_len, as a little-endian u16 (Packet::calculatePacketHash). */
export function packetHash(payloadType: number, payload: Buffer, pathLen: number): string {
  const h = createHash("sha256").update(Buffer.from([payloadType]));
  if (payloadType === PAYLOAD_TYPE_TRACE) h.update(Buffer.from([pathLen & 0xff, pathLen >> 8]));
  return h.update(payload).digest("hex").slice(0, 16);
}

/** How far a station's clock may be off before its timestamp is ignored. */
const CLOCK_SLACK_MS = 10 * 60_000;

/** When the station says it heard the packet, or `nowMs` when its clock is missing or clearly wrong. */
export function heardAt(ts: unknown, nowMs: number): number {
  if (typeof ts !== "string") return nowMs;
  // Some firmware sends no time zone. Read it as UTC: if it was local time, the slack rejects it.
  const s = /(Z|[+-]\d\d:?\d\d)$/i.test(ts) ? ts : `${ts}Z`;
  const t = Date.parse(s.replace(/(\.\d{3})\d+/, "$1"));
  return Number.isFinite(t) && Math.abs(t - nowMs) <= CLOCK_SLACK_MS ? t : nowMs;
}

const num = (v: unknown): number | null => {
  if (typeof v !== "number" && (typeof v !== "string" || v.trim() === "")) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function readMessage(topic: string, env: Record<string, unknown>, nowMs: number): McMessage {
  const hex = String(env.raw ?? env.data ?? "");
  if (hex.length < 4 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return { ok: false, reason: "not_packet", advert: null };

  let p: ReturnType<typeof stripPacketWrapper>;
  let advert: ParsedAdvert | null = null;
  try {
    p = stripPacketWrapper(Buffer.from(hex, "hex"));
    if (p.header.payload_type === PAYLOAD_TYPE_ADVERT) advert = parseAdvertPayload(p.payload);
  } catch {
    return { ok: false, reason: "bad_packet", advert: null };
  }

  // Stations also publish what they SENT: some as direction "tx", OpenHop as an "rx" with signal 0.
  // A radio that really heard something always reports a negative RSSI.
  const rssi = num(env.RSSI);
  if (String(env.direction ?? "rx").toLowerCase() !== "rx" || rssi === null || rssi >= 0 || rssi < -200) return { ok: false, reason: "not_heard", advert };

  // meshcore/<region>/<station key>/packets. The key in the topic has to agree with the one inside.
  const [, region, topicKey] = topic.split("/");
  const observer = String(env.origin_id ?? topicKey ?? "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(observer) || (topicKey ?? "").toLowerCase() !== observer) return { ok: false, reason: "bad_observer", advert };

  // Only a flood builds its path up as it travels. On a direct route the path lists the hops still to
  // come, so it says nothing about how far the packet has been or which radio was heard. A trace uses
  // the path field for signal readings.
  const flood = (p.header.route_type === 0 || p.header.route_type === 1) && p.header.payload_type !== PAYLOAD_TYPE_TRACE;
  // An advert sent on a direct route with an empty path is a zero-hop advert (Mesh::sendZeroHop): nothing
  // relays those, so it came straight from the sender. Other packets with an empty direct path may just
  // be on their last hop.
  const zeroHop = !flood && p.header.payload_type === PAYLOAD_TYPE_ADVERT && p.hop_count === 0;
  const path = p.path.toString("hex");
  const snr = num(env.SNR);
  const name = typeof env.origin === "string" ? env.origin.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
  return {
    ok: true, advert,
    rx: {
      observer, observer_name: name || null, region: region?.slice(0, 16) || null, heard_ms: heardAt(env.timestamp, nowMs),
      rssi: Math.round(rssi), snr: snr !== null && Math.abs(snr) <= 50 ? snr : null,
      hash: packetHash(p.header.payload_type, p.payload, p.path_len), payload_type: p.header.payload_type, payload_bytes: p.payload.length,
      route_type: p.header.route_type, hops: flood ? p.hop_count : zeroHop ? 0 : null,
      via_hash: flood && p.hop_count > 0 ? path.slice(-2 * p.path_hash_size) : "",
      path: flood ? path : "", path_hash_size: p.path_hash_size,
      sender: advert?.signature_valid ? advert.pubkey : null,
    },
  };
}
