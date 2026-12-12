import { test } from "node:test";
import { strict as assert } from "node:assert";
import { verify } from "node:crypto";
import {
  buildAdvertPayload, generateIdentity, publicKeyFromRaw,
  wrapFloodAdvertPacket, PAYLOAD_TYPE_ADVERT, ROUTE_TYPE_FLOOD, NODE_TYPE_REPEATER,
} from "../src/meshcore/advert.ts";

// Round-trip: a freshly built advert must (a) have the documented byte layout, (b) carry a
// valid ed25519 signature that verifies against its own pubkey, and (c) wrap into a flood
// advert packet with header 0x11 and no path.

test("buildAdvertPayload lays out bytes per docs.meshcore.io", () => {
  const id = generateIdentity();
  const fields = { name: "HopWatch Ingest", lat: 41.6172, lon: -87.1901, nodeType: NODE_TYPE_REPEATER, timestampSec: 1_800_000_000 };
  const payload = buildAdvertPayload(id, fields);
  const nameBytes = Buffer.from(fields.name, "utf8");
  const expectedLen = 32 /*pubkey*/ + 4 /*ts*/ + 64 /*sig*/ + 1 /*flags*/ + 4 + 4 /*latlon*/ + nameBytes.length;
  assert.equal(payload.length, expectedLen);
  assert.deepEqual(payload.subarray(0, 32), id.pubkey);
  assert.equal(payload.readUInt32LE(32), fields.timestampSec);
  // sig at 36..99
  // flags at 100: node type low nibble + has_latlon + has_name
  assert.equal(payload[100], NODE_TYPE_REPEATER | 0x10 | 0x80);
  // lat/lon are int32 LE * 1e6
  assert.equal(payload.readInt32LE(101), Math.round(fields.lat * 1_000_000));
  assert.equal(payload.readInt32LE(105), Math.round(fields.lon * 1_000_000));
  assert.deepEqual(payload.subarray(109), nameBytes);
});

test("ADVERT signature verifies against the advertised pubkey", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "test", lat: 0, lon: 0, timestampSec: 1_800_000_000 });
  // Reconstruct the signed bytes: pubkey || timestamp || appdata (sig lives between ts and appdata).
  const signed = Buffer.concat([payload.subarray(0, 36), payload.subarray(100)]);
  const sig = payload.subarray(36, 100);
  const pub = publicKeyFromRaw(id.pubkey);
  assert.equal(verify(null, signed, pub, sig), true);
});

test("ADVERT signature fails if any signed byte is tampered", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "test", lat: 0, lon: 0, timestampSec: 1_800_000_000 });
  // Flip one bit inside the appdata (e.g. in the name) and reconstruct.
  const tampered = Buffer.from(payload);
  tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0x01;
  const signed = Buffer.concat([tampered.subarray(0, 36), tampered.subarray(100)]);
  const sig = tampered.subarray(36, 100);
  const pub = publicKeyFromRaw(id.pubkey);
  assert.equal(verify(null, signed, pub, sig), false);
});

test("wrapFloodAdvertPacket prepends 0x11 header + path_len 0x80 (3-byte hashes, 0 hops)", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "x", timestampSec: 1_800_000_000 });
  const packet = wrapFloodAdvertPacket(payload);
  // header byte = route(1) | type(4)<<2 | version(0)<<6 = 0x11
  const expectedHeader = ROUTE_TYPE_FLOOD | (PAYLOAD_TYPE_ADVERT << 2);
  assert.equal(packet[0], expectedHeader);
  assert.equal(packet[0], 0x11);
  // path_len 0x80: hash-size code 2 (3-byte hashes), hop count 0, so no path bytes follow.
  assert.equal(packet[1], 0x80);
  // then payload
  assert.deepEqual(packet.subarray(2), payload);
  assert.ok(packet.length <= 255, "packet must fit MAX_TRANS_UNIT");
});

test("ADVERT without location omits the 8 lat/lon bytes", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "x", timestampSec: 1_800_000_000 });
  // 32 + 4 + 64 + 1 (flags) + 1 ("x") = 102
  assert.equal(payload.length, 102);
  const flags = payload[100] ?? 0;
  assert.equal(flags & 0x10, 0, "has_latlon flag must be clear");
  assert.equal(flags & 0x80, 0x80, "has_name flag must be set");
});
