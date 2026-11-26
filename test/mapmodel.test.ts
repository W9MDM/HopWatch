import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesModel, modelOptions, UNKNOWN_MODEL } from "../src/lib/mapicons.ts";

test("matchesModel: empty filter matches everything", () => {
  assert.equal(matchesModel("STATION_G2", ""), true);
  assert.equal(matchesModel(null, ""), true);
});

test("matchesModel: exact model only", () => {
  assert.equal(matchesModel("STATION_G2", "STATION_G2"), true);
  assert.equal(matchesModel("HELTEC_V3", "STATION_G2"), false);
  assert.equal(matchesModel(null, "STATION_G2"), false);
});

test("matchesModel: unknown matches nodes with no reported model", () => {
  assert.equal(matchesModel(null, UNKNOWN_MODEL), true);
  assert.equal(matchesModel(undefined, UNKNOWN_MODEL), true);
  assert.equal(matchesModel("", UNKNOWN_MODEL), true);
  assert.equal(matchesModel("RAK4631", UNKNOWN_MODEL), false);
});

test("modelOptions: counts, most common first, ties by name, unknown last", () => {
  const opts = modelOptions(["RAK4631", "STATION_G2", null, "STATION_G2", "HELTEC_V3", undefined, "RAK4631", "STATION_G2"]);
  assert.deepEqual(opts.map((o) => [o.value, o.count]), [
    ["STATION_G2", 3],
    ["RAK4631", 2],
    ["HELTEC_V3", 1],
    [UNKNOWN_MODEL, 2],
  ]);
  assert.equal(opts[0]!.label, "STATION_G2 (3)");
  assert.equal(opts[3]!.label, "unknown model (2)");
});

test("modelOptions: no unknown entry when every node reported a model", () => {
  assert.deepEqual(modelOptions(["T_DECK"]).map((o) => o.value), ["T_DECK"]);
  assert.deepEqual(modelOptions([]), []);
});
