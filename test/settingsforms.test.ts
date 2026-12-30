import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the TX settings form route never writes tx.armed (arm/disarm routes own it)", () => {
  const src = read("src/app/api/v1/admin/tx/route.ts");
  const post = src.slice(src.indexOf("export async function POST"));
  assert.doesNotMatch(post, /armed:\s*!!b\.armed/);
  assert.doesNotMatch(post, /\barmed\s*:/);
});

test("Tabs keeps an opened panel mounted instead of remounting it from page-load props", () => {
  const src = read("src/components/Tabs.tsx");
  assert.match(src, /hidden=\{t\.id !== active\}/);
  assert.doesNotMatch(src, /tabs\.find\(\(t\) => t\.id === active\)\?\.panel/);
});

test("the MeshCore settings tab is seeded with the stored CoreScope sources", () => {
  // The editor POSTs the whole sources array and saveOverrides replaces arrays, so an unseeded
  // editor deletes every configured source the first time anyone saves the tab.
  const page = read("src/app/admin/settings/page.tsx");
  assert.match(page, /sources: eff\.meshcore\.corescope\.sources\.map\(/);
});

test("CoreScope sources carry a per-source timeout from the schema to the worker", async () => {
  const { configSchema } = await import("../src/config/schema.ts");
  const MINIMAL = { version: 1, ingest: { brokers: [{ id: "b", host: "h", topics: ["msh/#"] }] } };
  const parsed = configSchema.parse({ ...MINIMAL, meshcore: { corescope: { sources: [{ id: "okimesh", url: "https://example.com" }] } } });
  assert.equal(parsed.meshcore.corescope.sources[0]?.timeout_seconds, 10);
  assert.throws(() => configSchema.parse({ ...MINIMAL, meshcore: { corescope: { sources: [{ id: "x", url: "u", timeout_seconds: 51 }] } } }));
  const { sourceTimeoutMs } = await import("../src/worker/meshcore.ts");
  assert.equal(sourceTimeoutMs({ timeout_seconds: 40 }), 40_000);
  assert.equal(sourceTimeoutMs({}), 10_000);
  assert.equal(sourceTimeoutMs({ timeout_seconds: 500 }), 50_000);
  assert.equal(sourceTimeoutMs({ timeout_seconds: 1 }), 5_000);
  // The admin page must hand the stored timeout to the editor, or a save would reset it.
  const page = readFileSync(new URL("../src/app/admin/settings/page.tsx", import.meta.url), "utf8");
  assert.match(page, /enabled: s\.enabled, timeout_seconds: s\.timeout_seconds \}/);
  const worker = readFileSync(new URL("../src/worker/meshcore.ts", import.meta.url), "utf8");
  assert.match(worker, /Promise\.all\(sources\.map\(\(src\) => pullOne\(src\)\)\)/);
});

test("every settings tab says which network it belongs to", () => {
  // HopWatch watches two unrelated meshes. A tab without a group would not be shown at all in the
  // grouped strip, so this also catches a new tab that silently disappears.
  const page = read("src/app/admin/settings/page.tsx");
  const groups = [...(page.match(/const SETTINGS_GROUPS[\s\S]*?\];/)?.[0] ?? "").matchAll(/\{ id: "([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(groups, ["site", "meshtastic", "meshcore"]);
  const strip = page.slice(page.indexOf("tabs={["));
  const tabs = [...strip.matchAll(/\{ id: "([a-z-]+)",(?: group: "([a-z]+)",)? label:/g)];
  assert.ok(tabs.length >= 17);
  for (const [, id, group] of tabs) assert.ok(groups.includes(group ?? ""), `settings tab "${id}" has no valid group`);
});
