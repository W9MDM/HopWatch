import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { disarmDoc } from "../src/db/appsettings.ts";

test("disarmDoc forces every arm switch off and every dry-run on", () => {
  const d = disarmDoc({
    tx: { enabled: true, armed: true, dry_run: false },
    bridge: { armed: true },
    feed: { armed: true },
    meshcore: { announce: { armed: true, dry_run: false }, bridge: { armed: true } },
  });
  const v = d as any;
  assert.equal(v.tx.armed, false);
  assert.equal(v.tx.dry_run, true);
  assert.equal(v.tx.enabled, true, "enabled is configuration, not an arm switch, and is kept");
  assert.equal(v.bridge.armed, false);
  assert.equal(v.feed.armed, false);
  assert.equal(v.meshcore.announce.armed, false);
  assert.equal(v.meshcore.announce.dry_run, true);
  assert.equal(v.meshcore.bridge.armed, false);
});

test("every armed key in the schema is covered by the restore disarm list", () => {
  // A new subsystem with its own `armed` flag must be added to ARM_FALSE_PATHS, or a restore of a
  // backup taken while it was armed would arm it on the target install.
  const schema = readFileSync(new URL("../src/config/schema.ts", import.meta.url), "utf8");
  const armedKeys = (schema.match(/\barmed: z\.boolean\(\)/g) ?? []).length;
  const src = readFileSync(new URL("../src/db/appsettings.ts", import.meta.url), "utf8");
  const list = src.match(/const ARM_FALSE_PATHS = \[([^\]]*)\]/)?.[1] ?? "";
  assert.equal((list.match(/"/g) ?? []).length / 2, armedKeys);
});

test("config restore and the first-run seed encrypt secrets before storing them", () => {
  const cb = readFileSync(new URL("../src/db/configbackup.ts", import.meta.url), "utf8");
  assert.match(cb, /disarmDoc\(encryptSecretPaths\(/);
  assert.match(cb, /encryptSecret\(String\(r\.password/);
  assert.match(cb, /encryptSecret\(String\(k\.key_b64/);
  assert.match(cb, /encryptTargets\(f\.targets\)/);
  const seed = readFileSync(new URL("../src/db/settings.ts", import.meta.url), "utf8");
  assert.match(seed, /encryptSecret\(br\.password/);
  assert.match(seed, /encryptSecret\(ck\.key\)/);
});
