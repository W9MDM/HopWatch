import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Static guard for a bug class no type can catch: a surface that emits node coordinates but never
// applies server.privacy.fuzz_positions.
//
// The setting is documented as covering "the maps and public API", and /map, /livemap and /coverage
// honoured it, but /api/v1/history, /api/v1/replay, /api/v1/nodes/{id}, /nodes/{id}, /replay and
// /site-planner all shipped exact coordinates to anonymous callers, several of them with a
// multi-hundred-point movement history. Nothing about that is visible at a call site: the query
// returns plain numbers and the route just serializes them.
//
// So: any file under src/app that reads a coordinate-bearing query must also resolve the fuzz
// decimals for the request. Adding a new position surface without the policy fails here.

const COORD_QUERIES = [
  "getMapNodes",
  "getMapAt",
  "getEstimatedMapNodes",
  "getReplayData",
  "getCoverage",
  "getNode",
  "getNodeBiography",
  "nodePositionTrack",
  "getLivemapData",
  // The reach family, the resilience cluster map, and the MeshCore overlay shipped exact pairs to
  // anonymous viewers until v0.3.35; listing them keeps a new caller from regressing.
  "getNodeReach",
  "getPacketReach",
  "getFleetReach",
  "positionsFor",
];

// src/lib is scanned too: the Discord bot posts node coordinates to a public channel from there.
const SCAN_DIRS = [join("src", "app"), join("src", "lib")];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e === "node_modules" || e === ".next") continue;
      walk(p, out);
    } else if (p.endsWith(".ts") || p.endsWith(".tsx")) {
      out.push(p);
    }
  }
  return out;
}

/** Strip line and block comments so a query named only in prose does not count as a read. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("every src/app and src/lib surface that reads coordinates also applies the fuzz policy", () => {
  const offenders: string[] = [];
  for (const file of SCAN_DIRS.flatMap((d) => walk(d))) {
    const src = stripComments(readFileSync(file, "utf8"));
    const used = COORD_QUERIES.filter((q) => new RegExp(`\\b${q}\\s*\\(`).test(src));
    if (used.length === 0) continue;
    if (!src.includes("fuzzDecimalsFor")) {
      offenders.push(`${file.replace(/\\/g, "/")} reads ${used.join(", ")} but never calls fuzzDecimalsFor`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `position-bearing surfaces must honour server.privacy.fuzz_positions:\n  ${offenders.join("\n  ")}`,
  );
});

test("the guard actually sees the coordinate queries (it is not vacuous)", () => {
  // A guard that matches nothing passes forever. Assert it finds the surfaces we know exist, so a
  // rename of a query or of the app directory cannot quietly disarm it.
  const hits = new Set<string>();
  for (const file of walk(join("src", "app"))) {
    const src = stripComments(readFileSync(file, "utf8"));
    for (const q of COORD_QUERIES) if (new RegExp(`\\b${q}\\s*\\(`).test(src)) hits.add(q);
  }
  for (const q of ["getMapAt", "getReplayData", "getCoverage", "getNode", "nodePositionTrack", "getNodeReach", "getPacketReach", "getFleetReach", "positionsFor"]) {
    assert.ok(hits.has(q), `${q} is no longer found in src/app: the guard's query list is stale`);
  }
});

test("the reach queries null the coordinates of a node whose position is suppressed", () => {
  // The map queries drop position_ignored rows in SQL; the reach family keeps the node in its tables,
  // so each coordinate it selects must go through unlessIgnored (or filter the row out).
  const q = readFileSync(join("src", "db", "queries.ts"), "utf8");
  for (const fn of ["getPacketReach", "getNodeReach", "getFleetReach"]) {
    const start = q.indexOf(`export async function ${fn}(`);
    assert.ok(start >= 0, `${fn} not found`);
    const body = q.slice(start, q.indexOf("\nexport ", start + 10));
    const raw = body.match(/\b(?:g?p|np)\.(?:latitude|longitude) AS (?:lat|lon)\b/g) ?? [];
    assert.deepEqual(raw, [], `${fn} selects a raw position column without unlessIgnored`);
    assert.match(body, /unlessIgnored\(/);
  }
  const los = q.slice(q.indexOf("export async function getLosEndpoint("));
  assert.match(los.slice(0, 600), /position_ignored = 0/);
  const res = readFileSync(join("src", "db", "resilience.ts"), "utf8");
  assert.match(res.slice(res.indexOf("export async function positionsFor(")), /position_ignored = 0/);
});

test("the Discord /node reply honours position suppression and the fuzz grid", () => {
  const bot = readFileSync(join("src", "lib", "discordbot.ts"), "utf8");
  const fn = bot.slice(bot.indexOf("async function cmdNode("));
  assert.match(fn.slice(0, 1500), /fuzzDecimalsFor\(cfg, false\)/);
  assert.match(fn.slice(0, 1500), /stripNodePosition/);
});
