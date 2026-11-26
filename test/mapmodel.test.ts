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

test("modelOptions: counts, alphabetical, unknown last", () => {
  const opts = modelOptions(["RAK4631", "STATION_G2", null, "STATION_G2", "HELTEC_V3", undefined, "RAK4631", "STATION_G2"]);
  assert.deepEqual(opts.map((o) => [o.value, o.count]), [
    ["HELTEC_V3", 1],
    ["RAK4631", 2],
    ["STATION_G2", 3],
    [UNKNOWN_MODEL, 2],
  ]);
  assert.equal(opts[2]!.label, "STATION_G2 (3)");
  assert.equal(opts[3]!.label, "unknown model (2)");
});

test("modelOptions: numbers sort naturally (V3 before V4 before V10)", () => {
  assert.deepEqual(modelOptions(["HELTEC_V10", "HELTEC_V4", "HELTEC_V3"]).map((o) => o.value), ["HELTEC_V3", "HELTEC_V4", "HELTEC_V10"]);
});

test("modelOptions: no unknown entry when every node reported a model", () => {
  assert.deepEqual(modelOptions(["T_DECK"]).map((o) => o.value), ["T_DECK"]);
  assert.deepEqual(modelOptions([]), []);
});

test("storedStepIndex: a missing or blank key is 'not set', never step 0", async () => {
  const { storedStepIndex } = await import("../src/lib/mapicons.ts");
  assert.equal(storedStepIndex(null, 9), null, "Number(null) is 0; that bug pinned Max hops to direct-only");
  assert.equal(storedStepIndex("", 9), null);
  assert.equal(storedStepIndex("  ", 9), null);
});

test("storedStepIndex: valid saved indexes, including 0, are kept; junk is ignored", async () => {
  const { storedStepIndex } = await import("../src/lib/mapicons.ts");
  assert.equal(storedStepIndex("0", 9), 0);
  assert.equal(storedStepIndex("8", 9), 8);
  assert.equal(storedStepIndex("9", 9), null);
  assert.equal(storedStepIndex("-1", 9), null);
  assert.equal(storedStepIndex("2.5", 9), null);
  assert.equal(storedStepIndex("abc", 9), null);
});
