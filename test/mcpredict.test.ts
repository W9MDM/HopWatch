import { test } from "node:test";
import assert from "node:assert/strict";
import { earthBulgeM as bulgeM } from "../src/lib/geo.ts";
import { compare, diffractionDb, predict, predictSettings } from "../src/meshcore/predict.ts";

const flat = (n = 128, h = 200) => new Array<number>(n + 1).fill(h);
const S = predictSettings({});

test("the Earth's curve raises the middle of a long path", () => {
  assert.ok(Math.abs(bulgeM(30, 30) - 53) < 0.5);
  assert.equal(bulgeM(0, 60), 0);
});

test("a short clear path loses only free-space path loss", () => {
  const p = predict(flat(), 1, { ...S, antenna_height_m: 50 });
  assert.equal(p.line_of_sight, true); assert.equal(p.blocked_db, 0);
  assert.ok(Math.abs(p.rssi - (22 + 6 - (32.44 + 20 * Math.log10(910.525)))) < 1e-9);
  assert.equal(p.snr, p.rssi + 117);
});

test("flat ground blocks low antennas once the horizon is passed, and height helps", () => {
  const at = (km: number, h: number) => diffractionDb(flat(), km, h, h, 910.525);
  assert.equal(at(10, 10).line_of_sight, true, "10 m antennas see about 26 km");
  assert.equal(at(60, 10).line_of_sight, false);
  assert.ok(at(60, 10).loss > at(30, 10).loss);
  assert.ok(at(60, 60).loss < at(60, 10).loss);
});

test("a ridge blocks a path the same from either end", () => {
  const g = flat(); g[40] = 320;
  const f = diffractionDb(g, 20, 10, 30, 910.525), b = diffractionDb([...g].reverse(), 20, 30, 10, 910.525);
  assert.equal(f.line_of_sight, false); assert.ok(f.loss > 20);
  assert.ok(Math.abs(f.loss - b.loss) < 1e-6);
});

test("grazing a single edge costs about 6 dB plus the empirical term", () => {
  // Edge exactly on the line between the ends: v = 0, J = 6.02 dB.
  const n = 100, km = 10, g = new Array<number>(n + 1).fill(-1000);
  g[0] = 0; g[n] = 0; g[50] = 10 - bulgeM(5, 5);
  const { loss } = diffractionDb(g, km, 10, 10, 910.525);
  assert.ok(Math.abs(loss - (6.03 + (1 - Math.exp(-6.03 / 6)) * 10.2)) < 0.1, String(loss));
});

test("only a wide gap counts, and a saturated SNR is not held against a strong link", () => {
  assert.equal(compare(-8, -15).verdict, "as_expected");
  assert.equal(compare(-8, -40).verdict, "better");
  assert.equal(compare(-8, 10).verdict, "worse");
  assert.deepEqual(compare(12.5, 45), { verdict: "as_expected", diff_db: 0 });
});

test("settings are forced into range", () => {
  assert.deepEqual(predictSettings({ tx_power_dbm: 99, antenna_height_m: "0", antenna_gain_dbi: null }), { ...S, tx_power_dbm: 37, antenna_height_m: 1 });
});
