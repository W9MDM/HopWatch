import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { ALIGN_COLLATION_SQL } from "../src/db/client.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the pool aligns literals and bound parameters with the database collation together", () => {
  // A unicode_ci connection against general_ci tables made the auto-welcome dedup read ~4M rows a tick.
  // Setting collation_connection alone fixed that and broke NULLIF(?, '') and HEX(x) LIKE ?, because
  // parameters follow character_set_client: ingest dropped every NodeInfo for three days.
  const names = ALIGN_COLLATION_SQL.findIndex((q) => /SET NAMES utf8mb4 COLLATE ', @@collation_database/.test(q));
  assert.equal(names, 0);
  assert.ok(ALIGN_COLLATION_SQL.some((q) => /^EXECUTE /.test(q)), "the SET NAMES is executed, not just built");
  assert.doesNotMatch(read("src/db/client.ts"), /["'`]SET collation_connection/);
});

test("tx_outbox has an index leading on created_by", () => {
  const dir = new URL("../db/migrations/", import.meta.url);
  const all = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
  assert.match(all, /ALTER TABLE tx_outbox ADD KEY ix_created_by \(created_by, created_at\)/);
});

test("auto-welcome skips its receptions aggregate when nobody new has appeared", () => {
  const src = read("src/worker/autoresponder.ts");
  const fn = src.slice(src.indexOf("export async function runWelcome("));
  const early = fn.indexOf("if (!fresh) return 0;");
  assert.ok(early > 0 && early < fn.indexOf("FROM receptions"), "the newcomer check must run before the aggregate");
});

test("the auto-responder evaluates each message once, not on every tick it is in the window", () => {
  const src = read("src/worker/autoresponder.ts");
  const fn = src.slice(src.indexOf("export async function runAutoResponder("), src.indexOf("export async function runWelcome("));
  assert.match(fn, /NOT EXISTS \(SELECT 1 FROM autoresponder_seen s WHERE s\.text_message_id = t\.id\)/);
  const mark = fn.indexOf("INSERT IGNORE INTO autoresponder_seen");
  assert.ok(mark > 0 && mark < fn.indexOf("for (const m of rows)"), "messages are marked before any reply is queued");
});

test("mobility folds only new position events after the one-time rebuild", () => {
  const src = read("src/worker/mobility.ts");
  assert.match(src, /WHERE event_id > \? AND event_id <= \?/);
  assert.match(src, /fixes {3}= fixes \+ VALUES\(fixes\)/);
  assert.match(src, /LEAST\(COALESCE\(min_lat, VALUES\(min_lat\)\), VALUES\(min_lat\)\)/);
  // The full-table REPLACE only runs when there is no watermark yet.
  assert.match(src, /if \(wm <= 0 \|\| wm > maxId\) \{\s*\/\/[^\n]*\n\s*await query\(`REPLACE INTO node_mobility/);
});

test("coverage_sample has covering indexes for both /wardrive modes", () => {
  const sql = read("db/migrations/0081_coverage_sample_covering.sql");
  assert.match(sql, /ADD KEY ix_signal \(hops, sample_time, latitude, longitude, rx_snr, rx_rssi, gateway_id, channel_id\)/);
  // Leading sample_time keeps the retention age DELETE indexed after ix_time is dropped.
  assert.match(sql, /ADD KEY ix_reach \(sample_time, latitude, longitude, hops, channel_id\)/);
});

test("/wardrive coverage aggregates go through the TTL cache", () => {
  const src = read("src/db/queries.ts");
  const fn = src.slice(src.indexOf("export async function getCoverageSamples("), src.indexOf("function coverageQuery("));
  assert.match(fn, /return cached\(key, COVERAGE_CACHE_MS,/);
  for (const part of ["reach", "days", "dec", "limit", "excludeMobile", "opts.channelId"]) assert.ok(fn.includes(part), `cache key covers ${part}`);
});

test("map snapshots and the filter lists are served through the TTL cache", () => {
  const q = read("src/db/queries.ts");
  for (const [fn, ttl] of [
    ["distinctBrokers", "LIST_CACHE_MS"], ["heardByMap", "MAP_CACHE_MS"], ["getMapData", "MAP_CACHE_MS"],
    ["getEstimatedMapNodes", "MAP_CACHE_MS"], ["getLiveMapData", "MAP_CACHE_MS"],
  ]) {
    const at = q.indexOf(`export function ${fn}(`);
    assert.ok(at >= 0, `${fn} is a cached wrapper`);
    assert.match(q.slice(at, q.indexOf("\n}\n", at)), new RegExp(`return cached\\(.*${ttl}`), `${fn} uses ${ttl}`);
  }
  // Filtered views must not share a cache entry with the unfiltered one.
  assert.match(q, /`map:\$\{JSON\.stringify\(\[filter\.broker \?\? "", filter\.channelId \?\? ""\]\)\}`/);
  assert.match(q, /`liveMap:\$\{hours\}:\$\{broker \?\? ""\}`/);
  assert.match(read("src/db/settings.ts"), /return cached\("distinctChannels", 60_000, loadDistinctChannels\)/);
});
