import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLatLon, validatePin } from "../src/lib/positionoverride.ts";

test("parseLatLon: Google Maps copy, space-separated, and extra whitespace", () => {
  assert.deepEqual(parseLatLon("41.569866140145436, -87.40336348956528"), { latitude: 41.569866140145436, longitude: -87.40336348956528 });
  assert.deepEqual(parseLatLon("41.5 -87.4"), { latitude: 41.5, longitude: -87.4 });
  assert.deepEqual(parseLatLon("  41.5 ,  -87.4  "), { latitude: 41.5, longitude: -87.4 });
});

test("parseLatLon: rejects anything that is not exactly two numbers", () => {
  assert.equal(parseLatLon(""), null);
  assert.equal(parseLatLon("41.5"), null);
  assert.equal(parseLatLon("41.5, -87.4, 200"), null);
  assert.equal(parseLatLon("41.5N, 87.4W"), null);
});

test("validatePin: accepts a normal pin and trims the note", () => {
  const v = validatePin({ latitude: 41.569866, longitude: -87.403363, note: "  on the water tower  " });
  assert.equal(v.ok, true);
  if (v.ok) assert.deepEqual(v.pin, { latitude: 41.569866, longitude: -87.403363, altitude_m: null, note: "on the water tower" });
});

test("validatePin: numeric strings and altitude", () => {
  const v = validatePin({ latitude: "41.5", longitude: "-87.4", altitude_m: "188" });
  assert.equal(v.ok, true);
  if (v.ok) { assert.equal(v.pin.latitude, 41.5); assert.equal(v.pin.altitude_m, 188); }
});

test("validatePin: rejects out-of-range, non-numbers, and the 0,0 no-fix value", () => {
  assert.equal(validatePin({ latitude: 91, longitude: 0 }).ok, false);
  assert.equal(validatePin({ latitude: 41, longitude: -181 }).ok, false);
  assert.equal(validatePin({ latitude: "abc", longitude: -87 }).ok, false);
  assert.equal(validatePin({}).ok, false);
  assert.equal(validatePin(null).ok, false);
  assert.equal(validatePin({ latitude: 0, longitude: 0 }).ok, false);
  assert.equal(validatePin({ latitude: 41, longitude: -87, altitude_m: 99999 }).ok, false);
});

test("validatePin: note is capped at 200 chars and empty note is null", () => {
  const long = validatePin({ latitude: 41, longitude: -87, note: "x".repeat(300) });
  assert.equal(long.ok && long.pin.note!.length, 200);
  const empty = validatePin({ latitude: 41, longitude: -87, note: "   " });
  assert.equal(empty.ok && empty.pin.note, null);
});
