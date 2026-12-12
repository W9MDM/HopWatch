import { test } from "node:test";
import { strict as assert } from "node:assert";
import { buildAdvertPayload, wrapFloodAdvertPacket, generateIdentity, NODE_TYPE_REPEATER } from "../src/meshcore/advert.ts";
import { parseAdvertPayload, parseMeshcorePacket, stripPacketWrapper } from "../src/meshcore/parse.ts";

// Round-trip: compose a signed ADVERT, wrap it, parse it back, and confirm every field.
// A regression here means our in-DB stored data for MeshCore nodes drifted from what a peer
// observer would publish, so this is the single most load-bearing test for the subsystem.

test("round-trip: an advert we build parses back to the same fields", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "Peer Node", lat: 41.5506, lon: -87.1632, nodeType: NODE_TYPE_REPEATER, timestampSec: 1_800_000_000 });
  const parsed = parseAdvertPayload(payload);
  assert.equal(parsed.pubkey, id.pubkey.toString("hex"));
  assert.equal(parsed.timestamp_sec, 1_800_000_000);
  assert.equal(parsed.node_type, NODE_TYPE_REPEATER);
  assert.equal(parsed.has_lat_lon, true);
  assert.ok(parsed.lat != null && Math.abs(parsed.lat - 41.5506) < 1e-5);
  assert.ok(parsed.lon != null && Math.abs(parsed.lon - -87.1632) < 1e-5);
  assert.equal(parsed.has_name, true);
  assert.equal(parsed.name, "Peer Node");
  assert.equal(parsed.signature_valid, true);
});

test("parseMeshcorePacket strips the FLOOD wrapper and decodes the ADVERT", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "a", timestampSec: 1_800_000_000 });
  const packet = wrapFloodAdvertPacket(payload);
  const { header, advert } = parseMeshcorePacket(packet);
  assert.equal(header.route_type, 1); // FLOOD
  assert.equal(header.payload_type, 4); // ADVERT
  assert.ok(advert, "expected an advert to be parsed");
  assert.equal(advert!.name, "a");
  assert.equal(advert!.signature_valid, true);
});

test("stripPacketWrapper consumes 4 transport-code bytes for TRANSPORT_DIRECT", () => {
  // Fake TRANSPORT_DIRECT ADVERT header (route=3, type=4): 0x13
  const header = 0x13;
  const transportCodes = Buffer.from([0, 0, 0, 0]);
  const payload = Buffer.alloc(100, 1); // dummy
  const packet = Buffer.concat([Buffer.from([header]), transportCodes, Buffer.from([0]), payload]);
  const out = stripPacketWrapper(packet);
  assert.equal(out.header.route_type, 3);
  assert.equal(out.header.payload_type, 4);
  assert.equal(out.payload.length, payload.length);
});

test("a tampered advert parses but signature_valid is false", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "n", timestampSec: 1_800_000_000 });
  const tampered = Buffer.from(payload);
  tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0x01;
  const parsed = parseAdvertPayload(tampered);
  assert.equal(parsed.signature_valid, false);
  // Fields still parse: we only reject the signature, not the structure.
  assert.equal(parsed.pubkey, id.pubkey.toString("hex"));
});

test("an advert without location leaves lat/lon null", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "n", timestampSec: 1_800_000_000 });
  const parsed = parseAdvertPayload(payload);
  assert.equal(parsed.has_lat_lon, false);
  assert.equal(parsed.lat, null);
  assert.equal(parsed.lon, null);
  assert.equal(parsed.name, "n");
});

// MeshCore path_len: bits 0-5 hop count, bits 6-7 hash size - 1 (Packet::readFrom). Every relay
// appends its hash, so a signed advert must still verify after any number of hops.
function relayedAdvertPacket(route: number, hops: number, hashSize: number, payload: Buffer): Buffer {
  const header = route | (4 << 2); // ADVERT
  const transport = route === 0 || route === 3 ? Buffer.from([0x34, 0x12, 0x78, 0x56]) : Buffer.alloc(0);
  const pathLen = ((hashSize - 1) << 6) | hops;
  const path = Buffer.alloc(hops * hashSize, 0xab);
  return Buffer.concat([Buffer.from([header]), transport, Buffer.from([pathLen]), path, payload]);
}

for (const route of [1, 0, 2, 3]) {
  for (const hashSize of [1, 2, 3]) {
    for (const hops of [0, 1, 2]) {
      test(`relayed advert verifies: route=${route} hashSize=${hashSize} hops=${hops}`, () => {
        const id = generateIdentity();
        const payload = buildAdvertPayload(id, { name: "Relay Test", timestampSec: 1_800_000_000 });
        const packet = relayedAdvertPacket(route, hops, hashSize, payload);
        const strip = stripPacketWrapper(packet);
        assert.equal(strip.hop_count, hops);
        assert.equal(strip.path_hash_size, hashSize);
        assert.deepEqual(strip.payload, payload);
        const { advert } = parseMeshcorePacket(packet);
        assert.equal(advert!.signature_valid, true);
        assert.equal(advert!.name, "Relay Test");
      });
    }
  }
}

test("stripPacketWrapper rejects the reserved hash-size code and oversize or truncated paths", () => {
  const payload = Buffer.alloc(110, 7);
  assert.throws(() => stripPacketWrapper(Buffer.concat([Buffer.from([0x11, 0xc1]), payload])), /reserved/);
  // 3-byte hashes x 22 hops = 66 bytes > MAX_PATH_SIZE (64)
  assert.throws(() => stripPacketWrapper(Buffer.concat([Buffer.from([0x11, 0x80 | 22]), payload])), /MAX_PATH_SIZE/);
  // claims 2 hops of 3 bytes but the packet ends inside the path
  assert.throws(() => stripPacketWrapper(Buffer.from([0x11, 0x82, 1, 2, 3, 4])), /truncated/);
  // TRANSPORT route cut off before path_len
  assert.throws(() => stripPacketWrapper(Buffer.from([0x10, 1, 2, 3])), /truncated/);
});

test("the old hop-budget reading fails a relayed advert (regression guard)", () => {
  const id = generateIdentity();
  const payload = buildAdvertPayload(id, { name: "r", timestampSec: 1_800_000_000 });
  const packet = relayedAdvertPacket(1, 1, 3, payload);
  // Skipping only the path_len byte leaves 3 path bytes on the payload: the advert is rejected,
  // either as a bad signature or (when shifted bytes read as a lat/lon flag) a structural error.
  let oldReading: boolean;
  try { oldReading = parseAdvertPayload(packet.subarray(2)).signature_valid; } catch { oldReading = false; }
  assert.equal(oldReading, false);
  assert.equal(parseMeshcorePacket(packet).advert!.signature_valid, true);
});
