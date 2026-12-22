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
