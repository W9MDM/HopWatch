import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bucketStarts, dashRange, dashScope, perHour, DASH_RANGES } from "../src/meshcore/dashboard.ts";
import { isStatusTopic, readStatus, stationSample } from "../src/meshcore/stationstatus.ts";

const KEY = "ab".repeat(32);
const TOPIC = `meshcore/TST/${KEY.toUpperCase()}/status`;
const env = (stats: unknown, over: Record<string, unknown> = {}) => ({ status: "online", origin: "Test Hill", origin_id: KEY.toUpperCase(), model: "Test_V1", stats, ...over });
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("a station report is read by name, and missing readings stay unknown", () => {
  const s = readStatus(TOPIC, env({ battery_mv: 4100, uptime_secs: 500, noise_floor: -101, tx_air_secs: 2, rx_air_secs: 40, recv_errors: 6, queue_len: 0 }))!;
  assert.deepEqual(s, { pubkey: KEY, name: "Test Hill", region: "TST", model: "Test_V1", uptime_s: 500, battery_mv: 4100, noise_floor_dbm: -101, queue_len: 0, tx_air_s: 2, rx_air_s: 40, recv_errors: 6 });
  const bare = readStatus(TOPIC, env({ battery_mv: 0, noise_floor: 0, uptime_secs: "7", recv_errors: 1e30 }))!;
  assert.equal(bare.battery_mv, null); assert.equal(bare.noise_floor_dbm, null); assert.equal(bare.uptime_s, null); assert.equal(bare.recv_errors, null);
});

test("reports that are offline, mismatched or not a status are refused", () => {
  assert.equal(readStatus(TOPIC, env({}, { status: "offline" })), null);
  assert.equal(readStatus(TOPIC, env(undefined)), null);
  assert.equal(readStatus(TOPIC, env([])), null);
  assert.equal(readStatus(TOPIC, env({}, { origin_id: "cd".repeat(32) })), null);
  assert.equal(readStatus("meshcore/TST/nothex/status", env({}, { origin_id: undefined })), null);
  assert.equal(isStatusTopic(`meshcore/TST/${KEY}/packets`), false);
});

test("station samples hold the change since the last report, and nothing across a restart", () => {
  const at = (uptime_secs: number, tx_air_secs: number, recv_errors: number) => readStatus(TOPIC, env({ uptime_secs, tx_air_secs, recv_errors }))!;
  const s = stationSample(at(1000, 10, 5), at(1100, 11, 8));
  assert.equal(s.tx_air_pct, 1); assert.equal(s.error_delta, 3); assert.equal(s.rx_air_pct, null);
  assert.equal(stationSample(null, at(1000, 10, 5)).tx_air_pct, null);
  assert.equal(stationSample(at(1000, 10, 5), at(30, 11, 8)).error_delta, null);
  assert.equal(stationSample(at(1000, 10, 5), at(1000, 10, 5)).tx_air_pct, null);
});

test("buckets cover the range and end with the one still filling up", () => {
  const now = Date.parse("2027-01-02T03:04:05Z");
  for (const r of DASH_RANGES) {
    const t = bucketStarts(now, r);
    assert.equal(t.length, (r.hours * 3600) / r.bucket_s + 1);
    assert.ok(t.every((x) => x % r.bucket_s === 0));
    assert.ok(t.at(-1)! <= now / 1000 && now / 1000 < t.at(-1)! + r.bucket_s);
  }
  assert.equal(dashRange("nope").hours, 24); assert.equal(dashRange("168").hours, 168);
  assert.equal(dashScope("all"), "all"); assert.equal(dashScope(undefined), "ours");
});

test("a part-filled bucket is a rate over the time it has had, and hidden while too short", () => {
  assert.equal(perHour(10, 0, 900, 900_000), 40);
  assert.equal(perHour(10, 0, 900, 5_000_000), 40);
  assert.equal(perHour(10, 0, 900, 450_000), 80);
  assert.equal(perHour(10, 0, 900, 100_000), null);
});

test("the dashboard goes through the public view of a repeater and never carries its address or errors", () => {
  const src = read("src/db/mcdashboard.ts");
  assert.match(src, /publicRepeater\(r\)/); assert.match(src, /publicEvent\(e\)/);
  assert.doesNotMatch(src, /base_url|last_error|tx_power|\.version_?\b.*snapshot/);
  assert.match(read("src/app/api/v1/mc/dashboard/route.ts"), /requireModule\(req, "meshcore"\)/);
  assert.match(read("src/app/meshcore/dashboard/page.tsx"), /moduleDenied\("meshcore"\)/);
});

test("a retained station report is not stored: the broker replays it however old it is", () => {
  assert.match(read("src/worker/meshcoreingest.ts"), /if \(retained\) return;/);
});
