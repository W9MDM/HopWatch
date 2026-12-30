import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildAdvertPayload, generateIdentity } from "../src/meshcore/advert.ts";
import { heardAt, packetHash, readMessage } from "../src/meshcore/reception.ts";

const OBS = "ab".repeat(32);
const TOPIC = `meshcore/TST/${OBS.toUpperCase()}/packets`;
const NOW = Date.parse("2027-01-02T03:04:05.000Z");
const wire = (route: number, type: number, hashSize: number, path: string, payload: Buffer) => Buffer.concat([
  Buffer.from([route | (type << 2)]), route === 0 || route === 3 ? Buffer.alloc(4) : Buffer.alloc(0),
  Buffer.from([((hashSize - 1) << 6) | (path.length / 2 / hashSize)]), Buffer.from(path, "hex"), payload,
]).toString("hex");
const env = (raw: string, over: Record<string, unknown> = {}) => ({ origin: "Test Hill", origin_id: OBS.toUpperCase(), timestamp: "2027-01-02T03:04:00.123456+00:00", direction: "rx", raw, SNR: "-3.5", RSSI: "-101", ...over });
const TEXT = Buffer.from("55aa010203040506", "hex");
const ok = (m: ReturnType<typeof readMessage>) => { assert.ok(m.ok, m.ok ? "" : m.reason); return m.rx; };

test("a relayed flood packet records its hops and the last relay, whose signal was measured", () => {
  const rx = ok(readMessage(TOPIC, env(wire(1, 5, 2, "11112222f00d", TEXT)), NOW));
  assert.equal(rx.hops, 3); assert.equal(rx.via_hash, "f00d"); assert.equal(rx.path, "11112222f00d");
  assert.equal(rx.rssi, -101); assert.equal(rx.snr, -3.5); assert.equal(rx.observer, OBS); assert.equal(rx.region, "TST");
  assert.equal(rx.heard_ms, Date.parse("2027-01-02T03:04:00.123Z"));
  assert.equal(rx.sender, null, "only adverts name their sender");
  assert.equal(ok(readMessage(TOPIC, env(wire(1, 5, 3, "", TEXT)), NOW)).via_hash, "");
});

test("a direct route or a trace never claims hops: its path is not a history", () => {
  for (const [route, type] of [[2, 2], [3, 2], [1, 9]] as const) {
    const rx = ok(readMessage(TOPIC, env(wire(route, type, 1, "aabb", TEXT)), NOW));
    assert.equal(rx.hops, null); assert.equal(rx.via_hash, ""); assert.equal(rx.path, "");
  }
});

test("what a station sent, or never heard over the air, is not a reception", () => {
  const raw = wire(1, 5, 1, "", TEXT);
  for (const over of [{ RSSI: "0", SNR: "0" }, { direction: "tx" }, { RSSI: undefined }, { RSSI: "" }, { RSSI: "x" }]) {
    const m = readMessage(TOPIC, env(raw, over), NOW);
    assert.equal(m.ok, false); assert.equal(!m.ok && m.reason, "not_heard");
  }
});

test("an advert names its sender only when the signature is good, and is still returned when self-sent", () => {
  const id = generateIdentity();
  const p = buildAdvertPayload(id, { name: "n", timestampSec: 1_800_000_000 });
  assert.equal(ok(readMessage(TOPIC, env(wire(1, 4, 1, "", p)), NOW)).sender, id.pubkey.toString("hex"));
  const bad = Buffer.from(p); bad[bad.length - 1]! ^= 1;
  assert.equal(ok(readMessage(TOPIC, env(wire(1, 4, 1, "", bad)), NOW)).sender, null);
  assert.equal(readMessage(TOPIC, env(wire(1, 4, 1, "", p), { RSSI: "0" }), NOW).advert?.name, "n");
});

test("every copy of a packet has the same hash whatever route it took; a trace also hashes path_len", () => {
  const a = ok(readMessage(TOPIC, env(wire(1, 5, 1, "", TEXT)), NOW)).hash;
  assert.equal(ok(readMessage(TOPIC, env(wire(0, 5, 3, "010203", TEXT)), NOW)).hash, a);
  assert.equal(a, createHash("sha256").update(Buffer.concat([Buffer.from([5]), TEXT])).digest("hex").slice(0, 16));
  assert.notEqual(packetHash(9, TEXT, 1), packetHash(9, TEXT, 2));
});

test("a station cannot report under another station's topic, and junk is refused", () => {
  const raw = wire(1, 5, 1, "", TEXT);
  const why = (t: string, e: Record<string, unknown>) => { const m = readMessage(t, e, NOW); return m.ok ? "ok" : m.reason; };
  assert.equal(why(TOPIC, env(raw, { origin_id: "cd".repeat(32) })), "bad_observer");
  assert.equal(why("meshcore/TST", env(raw, { origin_id: undefined })), "bad_observer");
  assert.equal(why(TOPIC, { status: "online" }), "not_packet");
  assert.equal(why(TOPIC, env("zz11")), "not_packet");
  assert.equal(why(TOPIC, env("11c1" + "00".repeat(20))), "bad_packet");
});

test("a station's clock is used only when it is close", () => {
  assert.equal(heardAt("2027-01-02T03:04:00.500000", NOW), Date.parse("2027-01-02T03:04:00.500Z"), "no zone reads as UTC");
  for (const t of ["2027-01-01T21:04:00", "1970-01-01T00:00:00Z", "junk", null, 5]) assert.equal(heardAt(t, NOW), NOW);
});

test("copies heard in the same second by different routes are kept apart", () => {
  const sql = readFileSync(new URL("../db/migrations/0084_mc_reception_copy_key.sql", import.meta.url), "utf8");
  assert.match(sql, /UNIQUE KEY uq_copy \(packet_id, observer_pubkey, heard_at, path\)/);
});

test("a zero-hop advert came straight from its sender; other empty direct paths stay unknown", () => {
  const p = buildAdvertPayload(generateIdentity(), { name: "n", timestampSec: 1_800_000_000 });
  assert.equal(ok(readMessage(TOPIC, env(wire(2, 4, 1, "", p)), NOW)).hops, 0);
  assert.equal(ok(readMessage(TOPIC, env(wire(2, 4, 1, "aa", p)), NOW)).hops, null);
  assert.equal(ok(readMessage(TOPIC, env(wire(2, 2, 1, "", TEXT)), NOW)).hops, null);
});
