import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeModel } from "../src/lib/hwoverride.ts";

test("normalizeModel: upper-cases, trims, and turns spaces/dashes into underscores", () => {
  assert.equal(normalizeModel("STATION_G3"), "STATION_G3");
  assert.equal(normalizeModel("  station_g3 "), "STATION_G3");
  assert.equal(normalizeModel("station g3"), "STATION_G3");
  assert.equal(normalizeModel("heltec-v4"), "HELTEC_V4");
});

test("normalizeModel: accepts models newer than our protobufs", () => {
  assert.equal(normalizeModel("SOME_FUTURE_BOARD_2"), "SOME_FUTURE_BOARD_2");
});

test("normalizeModel: rejects empty, non-strings, odd characters and over-long values", () => {
  assert.equal(normalizeModel(""), null);
  assert.equal(normalizeModel("   "), null);
  assert.equal(normalizeModel(null), null);
  assert.equal(normalizeModel(42), null);
  assert.equal(normalizeModel("G3<script>"), null);
  assert.equal(normalizeModel("_LEADING"), null);
  assert.equal(normalizeModel("A".repeat(65)), null);
});
