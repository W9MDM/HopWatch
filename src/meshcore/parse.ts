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

/** MeshCore's MAX_PATH_SIZE: the most path bytes a packet may carry. */
export const MAX_PATH_SIZE = 64;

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

/** Strip the packet wrapper and return the inner payload bytes. Layout for EVERY route type
 *  (MeshCore Packet::readFrom / docs/packet_format.md):
 *    header[1] + transport_codes[4, TRANSPORT_FLOOD (0) and TRANSPORT_DIRECT (3) only]
 *    + path_len[1] + path[hop_count * hash_size] + payload
 *  path_len is NOT a byte count: bits 0-5 are the hop count (one hash per relay that has
 *  forwarded the packet so far) and bits 6-7 are hash_size - 1 (1, 2 or 3 byte hashes; code 3
 *  is reserved and invalid). So 0x80 = 3-byte hashes, 0 hops, and the same advert after two
 *  relays reads 0x82 followed by 6 path bytes. Skipping the wrong number of bytes leaves path
 *  bytes on the front of the payload, which breaks the advert signature.
 */
export function stripPacketWrapper(packet: Buffer): { header: MeshCorePacketHeader; payload: Buffer; hop_count: number; path_hash_size: number; path_len: number; path: Buffer } {
  if (packet.length < 2) throw new Error("packet too short to have a header");
  const header = parsePacketHeader(packet[0]!);
  let off = 1;
  if (header.route_type === 0 || header.route_type === 3) off += 4; // transport codes (2 x u16)
  if (packet.length < off + 1) throw new Error("packet truncated before path_len");
  const pathLen = packet[off]!;
  off += 1;
  const hashSize = (pathLen >> 6) + 1;
  const hopCount = pathLen & 63;
  if (hashSize === 4) throw new Error("path_len uses the reserved hash-size code 3");
  const pathBytes = hashSize * hopCount;
  if (pathBytes > MAX_PATH_SIZE) throw new Error(`path of ${pathBytes} bytes exceeds MAX_PATH_SIZE`);
  const path = packet.subarray(off, off + pathBytes);
  off += pathBytes;
  if (packet.length <= off) throw new Error("packet truncated before payload");
  return { header, payload: packet.subarray(off), hop_count: hopCount, path_hash_size: hashSize, path_len: pathLen, path };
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
