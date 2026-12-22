import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the owner location pin requires admin-verified ownership", () => {
  const db = read("src/db/ownednodes.ts");
  const fn = db.slice(db.indexOf("export async function canPinObservedNode("));
  assert.match(fn.slice(0, 700), /owner_verified\) === 1/);
  assert.match(read("src/app/api/v1/owned/pin/route.ts"), /canPinObservedNode\(actor, num\)/);
  assert.doesNotMatch(db, /canEditObservedNode/, "the unverified check must not linger as a pin gate");
});

test("self-service claims and handle matches never mark ownership verified", () => {
  const db = read("src/db/ownednodes.ts");
  const claim = db.slice(db.indexOf("export async function claimNode("), db.indexOf("export async function assignOwnershipByHandle("));
  assert.match(claim, /owner_verified=\?/);
  assert.match(claim, /actor\.isAdmin \? 1 : 0/);
  const handle = db.slice(db.indexOf("export async function assignOwnershipByHandle("));
  assert.match(handle.slice(0, 900), /owner_verified=0/);
});

test("Discord sign-in matches imported owner tags on the unique username only", () => {
  const cb = read("src/app/api/v1/auth/discord/callback/route.ts");
  const calls = cb.match(/linkOwnership\([^)]*\)/g) ?? [];
  assert.ok(calls.length >= 2);
  for (const c of calls.filter((x) => !x.includes("username: string"))) {
    assert.doesNotMatch(c, /global_name/);
  }
});
