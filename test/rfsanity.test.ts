import { test } from "node:test";
import assert from "node:assert/strict";
import { plausibleSnr, plausibleRssi } from "../src/lib/rfsanity.ts";

test("plausibleSnr keeps real LoRa SNR values", () => {
  for (const v of [-20.75, -7.5, 0, 6.25, 14]) assert.equal(plausibleSnr(v), v);
});

test("plausibleSnr drops garbage floats from malformed uplinks", () => {
  assert.equal(plausibleSnr(1.54622e26), null);
  assert.equal(plausibleSnr(-1e9), null);
  assert.equal(plausibleSnr(Number.NaN), null);
  assert.equal(plausibleSnr(Number.POSITIVE_INFINITY), null);
  assert.equal(plausibleSnr(null), null);
  assert.equal(plausibleSnr(undefined), null);
});

test("plausibleRssi keeps real readings and drops impossible ones", () => {
  for (const v of [-135, -98, -40]) assert.equal(plausibleRssi(v), v);
  assert.equal(plausibleRssi(-32768), null);
  assert.equal(plausibleRssi(500), null);
  assert.equal(plausibleRssi(Number.NaN), null);
});
