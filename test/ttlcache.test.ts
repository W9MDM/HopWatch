import { test } from "node:test";
import assert from "node:assert/strict";
import { cached, clearCached } from "../src/lib/ttlcache.ts";

test("a fresh entry is served without calling the loader again", async () => {
  clearCached();
  let calls = 0;
  const load = async () => ++calls;
  assert.equal(await cached("k", 1000, load, 0), 1);
  assert.equal(await cached("k", 1000, load, 999), 1);
  assert.equal(calls, 1);
});

test("an expired entry is reloaded", async () => {
  clearCached();
  let calls = 0;
  const load = async () => ++calls;
  await cached("k", 1000, load, 0);
  assert.equal(await cached("k", 1000, load, 1000), 2);
});

test("concurrent callers share one in-flight load", async () => {
  clearCached();
  let calls = 0;
  let release!: (v: number) => void;
  const load = () => { calls++; return new Promise<number>((r) => { release = r; }); };
  const a = cached("k", 1000, load, 0);
  const b = cached("k", 1000, load, 1);
  release(7);
  assert.deepEqual(await Promise.all([a, b]), [7, 7]);
  assert.equal(calls, 1);
});

test("a failed load is not cached", async () => {
  clearCached();
  let calls = 0;
  const bad = async () => { calls++; throw new Error("db down"); };
  await assert.rejects(cached("k", 60_000, bad, 0));
  await new Promise((r) => setImmediate(r));
  assert.equal(await cached("k", 60_000, async () => { calls++; return 1; }, 1), 1);
  assert.equal(calls, 2);
});

test("distinct keys are cached separately", async () => {
  clearCached();
  assert.equal(await cached("a", 1000, async () => "A", 0), "A");
  assert.equal(await cached("b", 1000, async () => "B", 0), "B");
  assert.equal(await cached("a", 1000, async () => "X", 1), "A");
});
