import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isPlausibleLatLon } from "../src/lib/geo.ts";

test("isPlausibleLatLon accepts real coordinates and rejects what would break the map", () => {
  assert.equal(isPlausibleLatLon(41.6, -87.3), true);
  assert.equal(isPlausibleLatLon(-90, 180), true);
  assert.equal(isPlausibleLatLon(0, 10), true, "only the exact (0,0) pair is the no-fix placeholder");
  assert.equal(isPlausibleLatLon(0, 0), false);
  // MeshCore int32 / 1e6 reaches +/-2147, Meshtastic int32 / 1e7 reaches +/-214.
  assert.equal(isPlausibleLatLon(2147.48, 10), false);
  assert.equal(isPlausibleLatLon(41.6, 214.7), false);
  assert.equal(isPlausibleLatLon(NaN, 1), false);
  assert.equal(isPlausibleLatLon(null, 1), false);
  assert.equal(isPlausibleLatLon("41.6", "-87.3"), false);
});

test("every ingest path that stores a position runs the plausibility check", () => {
  const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  const pipe = src("ingest/pipeline.ts");
  assert.match(pipe, /case "position": \{\s*\/\/[^\n]*\n\s*if \(!isPlausibleLatLon\(parsed\.latitude, parsed\.longitude\)\) break;/);
  assert.match(pipe, /if \(isPlausibleLatLon\(parsed\.latitude, parsed\.longitude\)\) \{\s*await conn\.execute\(\s*`INSERT INTO node_positions[^`]*'map_report'/);
  assert.match(src("worker/meshcoreingest.ts"), /hasPos = advert\.has_lat_lon && isPlausibleLatLon\(advert\.lat, advert\.lon\)/);
  assert.match(src("worker/meshcore.ts"), /hasPos = isPlausibleLatLon\(node\.lat, node\.lon\)/);
});
