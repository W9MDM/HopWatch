import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The patcher's safety lives in its candidate SQL, which needs a database to run. These checks pin
// the clauses that keep it from leaking private traffic or airing other regions' text on our RF.
const src = readFileSync(new URL("../src/worker/patch.ts", import.meta.url), "utf8");
const candidateSql = src.slice(src.indexOf("SELECT tm.id"), src.indexOf("ORDER BY tm.id"));

test("patcher never selects a DM (to_node_id set) as a candidate", () => {
  assert.match(candidateSql, /tm\.to_node_id IS NULL/);
});

test("MQTT->RF is keyed on a copy heard on the local broker, not any broker", () => {
  assert.match(candidateSql, /r\.source_broker_id = \?\) AS on_local_mqtt/);
  assert.match(src, /if \(onLocalMqtt && !onRf && b\.mqtt_to_rf\)/);
  // The local broker id is the first bound parameter (it appears first in the SELECT list).
  assert.match(src, /\[b\.local_broker_id \|\| "", hold, ourNode\]/);
});

test("MQTT->RF backs off when the outbox is already backlogged", () => {
  assert.match(src, /backlog >= PATCH_BACKLOG_MAX/);
});
