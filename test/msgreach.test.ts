import { test } from "node:test";
import assert from "node:assert/strict";
import { reachBucket, median, summarize, dailyReach, REACH_BUCKETS } from "../src/lib/msgreach.ts";

test("reachBucket maps gateway counts onto the distribution buckets", () => {
  assert.equal(REACH_BUCKETS[reachBucket(0)]?.label, "0");
  assert.equal(REACH_BUCKETS[reachBucket(2)]?.label, "2");
  assert.equal(REACH_BUCKETS[reachBucket(4)]?.label, "3-4");
  assert.equal(REACH_BUCKETS[reachBucket(9)]?.label, "5-9");
  assert.equal(REACH_BUCKETS[reachBucket(40)]?.label, "10+");
});

test("median handles odd, even and empty input", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

test("summarize reports unheard and multi-gateway shares", () => {
  const s = summarize([0, 1, 2, 5, 0]);
  assert.equal(s.messages, 5);
  assert.equal(s.median, 1);
  assert.equal(s.unheardPct, 40);
  assert.equal(s.multiPct, 40);
  assert.deepEqual(s.buckets, [2, 1, 1, 0, 1, 0]);
  assert.equal(summarize([]).median, null);
});

test("dailyReach buckets by the local day, not the UTC day", () => {
  // 03:00 UTC on Nov 29 is still Nov 28 in Chicago (UTC-6).
  const rows = [
    { observed_at: "2026-11-29 03:00:00.000", gateways: 4 },
    { observed_at: "2026-11-29 15:00:00.000", gateways: 2 },
    { observed_at: "2026-11-29 16:00:00.000", gateways: 6 },
  ];
  assert.deepEqual(dailyReach(rows, "America/Chicago"), [
    { day: "2026-11-28", messages: 1, median: 4 },
    { day: "2026-11-29", messages: 2, median: 4 },
  ]);
  assert.equal(dailyReach(rows, "UTC").length, 1);
});
