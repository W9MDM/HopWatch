import { test } from "node:test";
import assert from "node:assert/strict";
import { isClientIpHeader, pickClientIp, rightmostForwarded } from "../src/lib/clientip.ts";

const hdrs = (h: Record<string, string>) => (name: string) => h[name] ?? null;

test("rightmostForwarded takes the entry the nearest proxy appended", () => {
  assert.equal(rightmostForwarded("203.0.113.77, 198.51.100.4"), "198.51.100.4");
  assert.equal(rightmostForwarded("198.51.100.4"), "198.51.100.4");
  assert.equal(rightmostForwarded(" 1.1.1.1 , ,"), "1.1.1.1");
  assert.equal(rightmostForwarded(null), "");
});

test("a forged leftmost X-Forwarded-For entry does not change the address", () => {
  // What the Cloudflare tunnel actually delivers when a client sends X-Forwarded-For itself.
  const real = "2601:243:c200:f281::1";
  const a = pickClientIp(hdrs({ "x-forwarded-for": `203.0.113.77,${real}` }), "x-forwarded-for");
  const b = pickClientIp(hdrs({ "x-forwarded-for": `198.51.100.9,${real}` }), "x-forwarded-for");
  assert.equal(a, real);
  assert.equal(a, b);
});

test("cf-connecting-ip and x-real-ip modes read their header", () => {
  const h = hdrs({ "x-forwarded-for": "6.6.6.6, 172.70.1.1", "cf-connecting-ip": "198.51.100.4", "x-real-ip": "192.0.2.5" });
  assert.equal(pickClientIp(h, "cf-connecting-ip"), "198.51.100.4");
  assert.equal(pickClientIp(h, "x-real-ip"), "192.0.2.5");
  assert.equal(pickClientIp(h, "x-forwarded-for"), "172.70.1.1");
});

test("missing configured header falls back, then to local", () => {
  assert.equal(pickClientIp(hdrs({ "x-forwarded-for": "6.6.6.6, 10.0.0.2" }), "cf-connecting-ip"), "10.0.0.2");
  assert.equal(pickClientIp(hdrs({ "x-real-ip": "192.0.2.5" }), "cf-connecting-ip"), "192.0.2.5");
  assert.equal(pickClientIp(hdrs({}), "x-forwarded-for"), "local");
});

test("values are capped and the setting is validated", () => {
  assert.equal(pickClientIp(hdrs({ "x-real-ip": "x".repeat(200) }), "x-real-ip").length, 64);
  assert.ok(isClientIpHeader("cf-connecting-ip"));
  assert.ok(!isClientIpHeader("true-client-ip"));
});
