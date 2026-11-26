import { generateKeyPairSync, sign, createPrivateKey, createPublicKey } from "node:crypto";

// MeshCore ADVERT payload and wire packet, per https://docs.meshcore.io/payloads/ and
// https://wiki.eastmesh.au/meshcore/packet-structure/. The two sources disagree on what the
// signature covers; we follow docs.meshcore.io (pubkey + timestamp + appdata), which is the
// official doc. We also follow docs.meshcore on "appdata.name has no terminator" (trailing byte
// is the last byte of the name, not a null).
//
// Byte layout of the ADVERT payload we construct:
//   0..31   public_key       32 bytes
//   32..35  timestamp        4 bytes (u32 LE, unix seconds)
//   36..99  signature        64 bytes (ed25519 over [pubkey || timestamp || appdata])
//   100     flags            1 byte (0x10=has_latlon, 0x80=has_name, low nibble=node_type)
//   [101..104] lat_e6        int32 LE, optional
//   [105..108] lon_e6        int32 LE, optional
//   [...]    name            N bytes, optional, trailing to end of appdata
//
// Wire packet wraps the payload:
//   header   1 byte (route_type[0..1] | payload_type<<2 | version<<6)
//   [transport_codes 4 bytes, only if route_type is 0 or 3]
//   path_len 1 byte
//   path     path_len bytes
//   payload  the ADVERT bytes above
// We publish FLOOD (route_type=1, no transport codes), payload_type=ADVERT (0x04), version=0,
// path_len=0. Header byte = 0x11.

export const PAYLOAD_TYPE_ADVERT = 0x04;
export const ROUTE_TYPE_FLOOD = 0x01;

export const NODE_TYPE_CHAT = 0x01;
export const NODE_TYPE_REPEATER = 0x02;
export const NODE_TYPE_ROOM_SERVER = 0x03;
export const NODE_TYPE_SENSOR = 0x04;

export interface MeshCoreKeyPair {
  pubkey: Buffer;   // 32 bytes
  privkey: Buffer;  // 32 bytes raw ed25519 seed
}

/** Generate a fresh ed25519 keypair. Returns raw 32-byte pubkey + 32-byte seed (both Buffers). */
export function generateIdentity(): MeshCoreKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  // Node's KeyObject gives the raw bytes via export(type=raw) only on newer Node; fall back to DER
  // parsing for broad compatibility. Ed25519 SPKI/PKCS8 has the raw key at known offsets:
  //   SPKI: last 32 bytes of the DER are the public key
  //   PKCS8: last 32 bytes of the DER are the private seed
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
  return {
    pubkey: Buffer.from(spki.subarray(spki.length - 32)),
    privkey: Buffer.from(pkcs8.subarray(pkcs8.length - 32)),
  };
}

/** Rebuild a KeyObject from a raw 32-byte ed25519 seed so Node's crypto.sign accepts it. */
function privateKeyFromSeed(seed: Buffer): ReturnType<typeof createPrivateKey> {
  if (seed.length !== 32) throw new Error(`privkey seed must be 32 bytes, got ${seed.length}`);
  // PKCS8 header for ed25519: fixed 16 bytes then the 32-byte seed inside an OCTET STRING.
  const header = Buffer.from([
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
  ]);
  return createPrivateKey({ key: Buffer.concat([header, seed]), format: "der", type: "pkcs8" });
}

/** And the pubkey side: wrap a 32-byte raw pubkey as SPKI so verify accepts it. */
export function publicKeyFromRaw(pubkey: Buffer): ReturnType<typeof createPublicKey> {
  const header = Buffer.from([
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
  ]);
  return createPublicKey({ key: Buffer.concat([header, pubkey]), format: "der", type: "spki" });
}

export interface AdvertFields {
  name: string;
  lat?: number;
  lon?: number;
  nodeType?: number; // low nibble of flags byte; defaults to NODE_TYPE_CHAT
  timestampSec?: number; // unix seconds; defaults to now
}

/** Compose the appdata bytes (flags + optional lat/lon + optional name). No terminator on name. */
function composeAppdata(fields: AdvertFields): Buffer {
  const hasLatLon = typeof fields.lat === "number" && typeof fields.lon === "number";
  const nameBytes = Buffer.from(fields.name, "utf8");
  const hasName = nameBytes.length > 0;
  const nodeType = (fields.nodeType ?? NODE_TYPE_CHAT) & 0x0f;
  let flags = nodeType;
  if (hasLatLon) flags |= 0x10;
  if (hasName) flags |= 0x80;

  const parts: Buffer[] = [Buffer.from([flags])];
  if (hasLatLon) {
    const latE6 = Math.round(fields.lat! * 1_000_000);
    const lonE6 = Math.round(fields.lon! * 1_000_000);
    const latBuf = Buffer.alloc(4); latBuf.writeInt32LE(latE6, 0);
    const lonBuf = Buffer.alloc(4); lonBuf.writeInt32LE(lonE6, 0);
    parts.push(latBuf, lonBuf);
  }
  if (hasName) parts.push(nameBytes);
  return Buffer.concat(parts);
}

/**
 * Build a fully-signed ADVERT payload (100 + appdata.length bytes). Signs
 * pubkey || timestamp || appdata with the provided privkey seed per docs.meshcore.io.
 */
export function buildAdvertPayload(id: MeshCoreKeyPair, fields: AdvertFields): Buffer {
  if (id.pubkey.length !== 32) throw new Error("pubkey must be 32 bytes");
  const ts = Math.floor((fields.timestampSec ?? Date.now() / 1000));
  const tsBuf = Buffer.alloc(4); tsBuf.writeUInt32LE(ts >>> 0, 0);
  const appdata = composeAppdata(fields);
  const signed = Buffer.concat([id.pubkey, tsBuf, appdata]);
  const privKey = privateKeyFromSeed(id.privkey);
  const sig = sign(null, signed, privKey);
  if (sig.length !== 64) throw new Error(`ed25519 signature expected 64 bytes, got ${sig.length}`);
  return Buffer.concat([id.pubkey, tsBuf, sig, appdata]);
}

/**
 * Wrap a payload into a FLOOD ADVERT wire packet. Byte 0 is the header (route=FLOOD,
 * type=ADVERT, version=0, i.e. 0x11). Byte 1 is 0x80: in the FLOOD route (unlike
 * TRANSPORT_FLOOD which carries 4 transport-code bytes here), byte 1 is a one-byte hop
 * budget that observers consistently see as 0x80 in real MeshCore adverts (see CoreScope's
 * `transmissions.raw_hex` samples). The spec pages conflate this field with path_length;
 * the on-wire reality is the budget. Empty path follows (no bytes).
 */
export function wrapFloodAdvertPacket(payload: Buffer): Buffer {
  const header = (0 << 6) | (PAYLOAD_TYPE_ADVERT << 2) | ROUTE_TYPE_FLOOD; // 0x11
  const hopBudget = 0x80;
  const bytes = Buffer.concat([Buffer.from([header, hopBudget]), payload]);
  if (bytes.length > 255) throw new Error(`advert packet exceeds 255 bytes: ${bytes.length}`);
  return bytes;
}
