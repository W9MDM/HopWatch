import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { configSchema } from "../src/config/schema.ts";

// The alerts table was never pruned: node-offline / gateway-silent churn had grown it to ~470k rows
// in five months. retention.alert_days prunes RESOLVED alerts only, because the alert engine dedups
// new firings against open ones (a deleted open alert would re-fire on the next tick).

const MINIMAL = { version: 1, ingest: { brokers: [{ id: "b", host: "h", topics: ["msh/#"] }] } } as const;

test("retention.alert_days defaults to 90 and accepts 0 (keep forever)", () => {
  assert.equal(configSchema.parse(MINIMAL).retention.alert_days, 90);
  assert.equal(configSchema.parse({ ...MINIMAL, retention: { alert_days: 0 } }).retention.alert_days, 0);
  assert.throws(() => configSchema.parse({ ...MINIMAL, retention: { alert_days: -1 } }));
});

test("alert pruning never deletes open alerts", () => {
  const src = readFileSync(new URL("../src/worker/retention.ts", import.meta.url), "utf8");
  const del = src.match(/DELETE FROM alerts[^`]*/);
  assert.ok(del, "retention.ts prunes the alerts table");
  assert.match(del[0], /resolved_at IS NOT NULL/);
  assert.match(del[0], /LIMIT \d+/);
});

test("admin General route falls back to the schema defaults for every retention key", () => {
  const defaults = configSchema.parse(MINIMAL).retention as Record<string, unknown>;
  const route = readFileSync(new URL("../src/app/api/v1/admin/general/route.ts", import.meta.url), "utf8");
  for (const [k, v] of Object.entries(defaults)) {
    if (k === "raw_payload_days" || k === "decoded_packet_days") continue; // handled by the raw<=decoded invariant above the object
    if (typeof v === "boolean") {
      assert.match(route, new RegExp(`${k}: b\\.retention\\?\\.${k}`), `${k} is saved by the admin route`);
      continue;
    }
    assert.match(route, new RegExp(`${k}: num\\(b\\.retention\\?\\.${k}, ${v},`), `${k} falls back to the schema default ${v}`);
  }
});
