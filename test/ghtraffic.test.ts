import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeTraffic, normalizeRepo, releaseAssets, referrers, totals, utcDay } from "../src/lib/ghtraffic.ts";

test("normalizeRepo accepts owner/name and strips URL forms", () => {
  assert.equal(normalizeRepo("W9MDM/HopWatch"), "W9MDM/HopWatch");
  assert.equal(normalizeRepo(" https://github.com/W9MDM/HopWatch.git/ "), "W9MDM/HopWatch");
  assert.equal(normalizeRepo("W9MDM"), null);
  assert.equal(normalizeRepo("a/b/c"), null);
  assert.equal(normalizeRepo("a b/c"), null);
});

test("utcDay slices GitHub timestamps", () => {
  assert.equal(utcDay("2026-11-15T00:00:00Z"), "2026-11-15");
  assert.equal(utcDay(42), null);
  assert.equal(utcDay("nope"), null);
});

test("mergeTraffic joins clones and views by day, oldest first", () => {
  const rows = mergeTraffic(
    { count: 5, uniques: 3, clones: [{ timestamp: "2026-11-16T00:00:00Z", count: 4, uniques: 2 }, { timestamp: "2026-11-15T00:00:00Z", count: 1, uniques: 1 }] },
    { count: 7, uniques: 2, views: [{ timestamp: "2026-11-16T00:00:00Z", count: 7, uniques: 2 }, { timestamp: "bad", count: 9 }] },
  );
  assert.deepEqual(rows, [
    { day: "2026-11-15", clones: 1, clone_uniques: 1, views: 0, view_uniques: 0 },
    { day: "2026-11-16", clones: 4, clone_uniques: 2, views: 7, view_uniques: 2 },
  ]);
  assert.deepEqual(totals(rows), { clones: 5, views: 7, days: 2 });
});

test("mergeTraffic tolerates missing or error bodies", () => {
  assert.deepEqual(mergeTraffic(null, { message: "Must have push access" }), []);
});

test("releaseAssets flattens assets and skips drafts", () => {
  const out = releaseAssets([
    { tag_name: "v0.3.18", assets: [{ name: "HopWatch-0.3.18.tar.gz", download_count: 3 }] },
    { tag_name: "v9", draft: true, assets: [{ name: "x", download_count: 1 }] },
    { tag_name: "v0.2.40", assets: [{ name: "HopWatch-0.2.40.tar.gz", download_count: -1 }] },
  ]);
  assert.deepEqual(out, [
    { tag: "v0.3.18", asset: "HopWatch-0.3.18.tar.gz", downloads: 3 },
    { tag: "v0.2.40", asset: "HopWatch-0.2.40.tar.gz", downloads: 0 },
  ]);
  assert.deepEqual(releaseAssets({ message: "x" }), []);
});

test("referrers maps count to views and drops blanks", () => {
  assert.deepEqual(referrers([{ referrer: "github.com", count: 4, uniques: 2 }, { referrer: "", count: 1 }]), [
    { referrer: "github.com", views: 4, uniques: 2 },
  ]);
});
