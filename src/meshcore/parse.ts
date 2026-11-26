import { verify } from "node:crypto";
import { publicKeyFromRaw, PAYLOAD_TYPE_ADVERT, ROUTE_TYPE_FLOOD } from "./advert.ts";

// Inverse of src/meshcore/advert.ts: parse a wire-format MeshCore packet and (if it is an
// ADVERT) verify the signature and extract the identity fields we care about for mc_node.
// Follows the same spec as the composer; byte offsets below reference the ADVERT payload,
// not the outer packet wrapper.

export interface MeshCorePacketHeader {
  route_type: number;
  payload_type: number;
  payload_version: number;
}

export interface ParsedAdvert {
  pubkey: string;        // hex
  timestamp_sec: number;
  flags: number;         // raw byte
  node_type: number;     // flags & 0x0f
  has_lat_lon: boolean;
  lat: number | null;
  lon: number | null;
  has_name: boolean;
  name: string | null;
  signature_valid: boolean;
}

/** Parse a wire-format packet header byte. */
export function parsePacketHeader(b: number): MeshCorePacketHeader {
  return {
    route_type: b & 0x03,
    payload_type: (b >> 2) & 0x0f,
    payload_version: (b >> 6) & 0x03,
  };
}

/** Strip the packet wrapper and return the inner payload bytes. Observed layouts:
 *   FLOOD (1) / DIRECT (2):  header[1] + hop_budget[1]                        + payload
 *   TRANSPORT_FLOOD (0) / TRANSPORT_DIRECT (3):
 *     header[1] + transport_codes[4] + path_len[1] + path[path_len] + payload
 *
 *   The path_len byte sits AFTER the transport_codes for the TRANSPORT_* routes, per the real
 *   wire data stored in CoreScope's transmissions table (e.g. id=8: `13 00000000 00 e282...`).
 */
export function stripPacketWrapper(packet: Buffer): { header: MeshCorePacketHeader; payload: Buffer } {
  if (packet.length < 2) throw new Error("packet too short to have a header");
  const header = parsePacketHeader(packet[0]!);
  let off = 1;
  if (header.route_type === 0 || header.route_type === 3) {
    off += 4; // transport_codes (region_code u16 LE + sub_region_code u16 LE)
    if (packet.length < off + 1) throw new Error("packet truncated before path_len");
    const pathLen = packet[off]!;
    off += 1 + pathLen;
  } else {
    off += 1; // hop budget / TTL byte
  }
  if (packet.length < off) throw new Error("packet truncated before payload");
  return { header, payload: packet.subarray(off) };
}

/**
 * Parse an ADVERT payload. Verifies the ed25519 signature against the advertised pubkey
 * and returns the decoded fields. Does NOT throw on a bad signature; `signature_valid` on
 * the result records the outcome so a caller can store the packet while flagging it.
 */
export function parseAdvertPayload(payload: Buffer): ParsedAdvert {
  if (payload.length < 100) throw new Error(`advert payload too short: ${payload.length} bytes`);
  const pubkeyBuf = payload.subarray(0, 32);
  const timestampSec = payload.readUInt32LE(32);
  const sig = payload.subarray(36, 100);
  const appdata = payload.subarray(100);

  // Re-create what the composer signed and verify.
  const signed = Buffer.concat([pubkeyBuf, payload.subarray(32, 36), appdata]);
  let signature_valid = false;
  try {
    signature_valid = verify(null, signed, publicKeyFromRaw(pubkeyBuf), sig);
  } catch {
    signature_valid = false;
  }

  // Walk the appdata optional fields.
  const flags = appdata[0] ?? 0;
  const nodeType = flags & 0x0f;
  const hasLatLon = (flags & 0x10) !== 0;
  const hasName = (flags & 0x80) !== 0;
  let off = 1;
  let lat: number | null = null;
  let lon: number | null = null;
  if (hasLatLon) {
    if (appdata.length < off + 8) throw new Error("appdata lat/lon truncated");
    lat = appdata.readInt32LE(off) / 1_000_000;
    lon = appdata.readInt32LE(off + 4) / 1_000_000;
    off += 8;
  }
  // feature1 / feature2 skipped: we do not consume them, so skip their bytes if flagged
  if ((flags & 0x20) !== 0) off += 2;
  if ((flags & 0x40) !== 0) off += 2;
  let name: string | null = null;
  if (hasName) {
    // docs.meshcore: name runs to end of appdata, no terminator. Strip a trailing NUL if present
    // (EastMesh's reading) to accept both conventions.
    const nameBuf = appdata.subarray(off);
    const last = nameBuf.length > 0 ? nameBuf[nameBuf.length - 1] : 0;
    const trimmed = last === 0 ? nameBuf.subarray(0, nameBuf.length - 1) : nameBuf;
    name = trimmed.toString("utf8");
  }

  return {
    pubkey: pubkeyBuf.toString("hex"),
    timestamp_sec: timestampSec,
    flags,
    node_type: nodeType,
    has_lat_lon: hasLatLon,
    lat,
    lon,
    has_name: hasName,
    name,
    signature_valid,
  };
}

/** Parse a full wire packet and (for ADVERTs) return the decoded advert. Other payload types
 *  return null for the advert field but still give you the header. */
export function parseMeshcorePacket(packet: Buffer): { header: MeshCorePacketHeader; advert: ParsedAdvert | null } {
  const { header, payload } = stripPacketWrapper(packet);
  if (header.payload_type !== PAYLOAD_TYPE_ADVERT) return { header, advert: null };
  return { header, advert: parseAdvertPayload(payload) };
}

export { PAYLOAD_TYPE_ADVERT, ROUTE_TYPE_FLOOD };
