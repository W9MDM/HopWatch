import { test } from "node:test";
import assert from "node:assert/strict";
import { alongLoop, buildNodes, buildTraffic, flood, inLake, isDemoNodeId, makeRadio, makeRng, receive } from "../src/demo/mesh.ts";
import { classifyReception } from "../src/meshtastic/classify.ts";

const END = Date.UTC(2026, 5, 15);
const DAY = 86_400_000;

test("demo nodes: recognizable ids, unique relay bytes and names, on dry land", () => {
  const nodes = buildNodes();
  assert.ok(nodes.length >= 60);
  assert.ok(nodes.every((n) => isDemoNodeId(n.id)));
  assert.ok(!isDemoNodeId(0x0a75915f));
  assert.equal(new Set(nodes.map((n) => n.id & 0xff)).size, nodes.length);
  assert.equal(new Set(nodes.map((n) => n.long)).size, nodes.length);
  assert.equal(new Set(nodes.map((n) => n.short)).size, nodes.length);
  assert.ok(nodes.every((n) => n.short.length <= 4 && n.publicKey.length === 32));
  assert.ok(nodes.filter((n) => n.site === "town" && !n.gateway).every((n) => !inLake([n.lat, n.lon])));
  assert.ok(inLake([39.1, -120.03]) && !inLake([39.327, -120.185]));
});

test("demo mesh is deterministic", () => {
  const nodes = buildNodes();
  const a = buildTraffic({ nodes, startMs: END - DAY, endMs: END });
  assert.deepEqual(a, buildTraffic({ nodes: buildNodes(), startMs: END - DAY, endMs: END }));
  assert.ok(a.every((e, i) => e.atMs < END && (i === 0 || e.atMs >= a[i - 1]!.atMs)));
});

test("demo flood: hop counts, paths and relays agree", () => {
  const nodes = buildNodes(), rng = makeRng(3);
  const src = nodes.find((n) => n.site === "town")!;
  const heard = flood(src, [src.lat, src.lon], nodes, makeRadio(), rng);
  assert.ok(heard.size > nodes.length / 2);
  assert.ok(!heard.has(src.id));
  for (const h of heard.values()) {
    assert.equal(h.path.length, h.hops);
    assert.equal(h.relay.id, h.hops === 0 ? src.id : h.path.at(-1)!.id);
    assert.ok(!["CLIENT_MUTE", "TRACKER"].includes(h.hops === 0 ? "" : h.relay.role));
  }
});

test("demo receptions classify as direct, relayed and self, and private traffic stays unreadable", () => {
  const nodes = buildNodes(), radio = makeRadio(), rng = makeRng(4);
  const seen = new Set<string>();
  for (const e of buildTraffic({ nodes, startMs: END - DAY, endMs: END })) {
    for (const { env } of receive(e, nodes, radio, rng)) {
      const p = env.packet;
      const cls = classifyReception({ gatewayId: env.gatewayId, fromNodeId: p.from, rxRssi: p.rxRssi, rxSnr: p.rxSnr, hopStart: p.hopStart, hopLimit: p.hopLimit, relayNode: p.relayNode });
      seen.add(cls.class);
      assert.ok(p.hopLimit! >= 0 && p.hopLimit! <= p.hopStart!);
      if (env.channelId !== "LongFast") assert.equal(p.decoded, null);
    }
  }
  assert.deepEqual([...seen].sort(), ["mqtt_self", "rf_direct", "rf_relayed"]);
});

test("the drive around the lake wraps", () => {
  assert.deepEqual(alongLoop(0), alongLoop(1));
  assert.deepEqual(alongLoop(-0.25), alongLoop(0.75));
});
