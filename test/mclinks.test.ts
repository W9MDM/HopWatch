import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLinks, quality, splitShort, trendOf, type LinkDay } from "../src/meshcore/links.ts";

const ST = "aa".repeat(32), R = "0735bc" + "1".repeat(58);
const day = (d: string, over: Partial<LinkDay> = {}): LinkDay => ({ station: ST, from: "0735bc", day: d, n: 10, snr_n: 10, snr_sum: -50, rssi_sum: -1100, first: `${d} 01:00:00`, last: `${d} 02:00:00`, ...over });
const T = "2027-01-15";

test("a relay's long and short hashes join only when both can mean just that radio", () => {
  const radios = new Map([["0735bc", { pubkey: R, name: "Tower" }], ["0735", { pubkey: R, name: "Tower" }]]);
  const l = buildLinks([day("2027-01-14"), day("2027-01-15", { from: "0735", n: 30, snr_n: 30, snr_sum: 150, rssi_sum: -3000 }), day("2027-01-15", { from: "07" })], radios, T);
  assert.equal(l.length, 2);
  assert.deepEqual([l[0]!.from, l[0]!.name, l[0]!.packets, l[0]!.days_heard, l[0]!.known], [R, "Tower", 40, 2, true]);
  assert.equal(l[0]!.snr, 2.5, "weighted by packets, not by day");
  assert.equal(l[0]!.rssi, -102.5);
  assert.deepEqual([l[1]!.from, l[1]!.known], ["07", false]);
});

test("a station is never its own link, and a missing SNR is not zero", () => {
  assert.equal(buildLinks([day(T, { from: ST })], new Map(), T).length, 0);
  const l = buildLinks([day(T, { snr_n: 0, snr_sum: null })], new Map(), T)[0]!;
  assert.equal(l.snr, null); assert.equal(l.quality, "unknown");
});

test("quality is measured from the SF7 decode limit", () => {
  assert.deepEqual([12, 2.5, 2.4, -3.5, -3.6, -9, null].map(quality), ["strong", "strong", "fair", "fair", "edge", "edge", "unknown"]);
});

test("a trend needs enough packets in both weeks and a real change", () => {
  const wk = (d: string, n: number, snr: number) => day(d, { n, snr_n: n, snr_sum: n * snr });
  assert.deepEqual(trendOf([wk("2027-01-15", 20, -5), wk("2027-01-05", 20, 0)], T), { trend: "worse", db: -5 });
  assert.equal(trendOf([wk("2027-01-09", 20, 3), wk("2027-01-08", 20, 0)], T).trend, "better", "7 days each side");
  assert.equal(trendOf([wk("2027-01-15", 20, 1), wk("2027-01-05", 20, 0)], T).trend, "steady");
  assert.equal(trendOf([wk("2027-01-15", 500, -5), wk("2027-01-05", 19, 0)], T).trend, "unknown");
  assert.equal(trendOf([wk("2027-01-15", 20, -5), wk("2027-01-01", 20, 0)], T).trend, "unknown", "older than two weeks does not count");
});

test("one-byte IDs are set apart, with a likely name only when a single heard radio fits", () => {
  const radios = new Map([["0735bc", { pubkey: R, name: "Tower" }]]);
  const one = splitShort(buildLinks([day(T), day(T, { from: "07" }), day(T, { from: "99" })], radios, T));
  assert.equal(one.main.length, 1); assert.equal(one.main[0]!.packets, 10, "not added in");
  assert.deepEqual(one.short.map((x) => x.likely).sort(), ["Tower", null].sort());
  assert.equal(splitShort(buildLinks([day(T), day(T, { from: "07ff" }), day(T, { from: "07" })], radios, T)).short[0]!.likely, null);
});
