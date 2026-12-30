import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { OpenHopError, normalizeBaseUrl, parseOpenHop, pollOpenHop, type OpenHopSnapshot } from "../src/meshcore/openhop.ts";
import { alertText, counterDelta, fmtSpan, restarted, stepRepeater, type PrevStatus } from "../src/meshcore/repeaterstate.ts";
import { repeaterSettings } from "../src/meshcore/repeatersettings.ts";
import { sampleFrom } from "../src/worker/mcrepeaters.ts";
import { publicEvent, publicRepeater, type RepeaterOverview } from "../src/db/mcrepeater.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const K = (c: string) => c.repeat(64);

// Shaped like OpenHop 1.1's /api/stats and /api/hardware_stats, with invented values. The config block
// is in the real reply too, credentials included, which is why it is here.
const STATS = {
  local_hash: "0xaaaa", rx_count: 1000, forwarded_count: 400, dropped_count: 600, crc_error_count: 7,
  uptime_seconds: 5000, noise_floor_dbm: -112.5, total_airtime_ms: 60_000, total_rx_airtime_ms: 240_000,
  public_key: K("a").toUpperCase(), version: "1.1.5", radio_status: "ok",
  neighbors: {
    [K("a")]: { node_name: "Itself", zero_hop: true, rssi: -20, snr: 10 },
    [K("b")]: { node_name: "Near\u0007 Repeater", is_repeater: true, contact_type: "Repeater", zero_hop: true, rssi: -91, snr: 6.25, advert_count: 12, first_seen: 1_800_000_000, last_seen: 1_800_000_600, latitude: 40.1, longitude: -86.1 },
    [K("c")]: { node_name: "Far Away", is_repeater: true, zero_hop: false, rssi: -80, snr: 9 },
    [K("d")]: { node_name: null, zero_hop: true, rssi: 0, snr: 0 },
    "not-a-key": { node_name: "x", zero_hop: true },
  },
  config: {
    node_name: "TEST.Repeater",
    repeater: { mode: "forward", latitude: 40.123456, longitude: -86.654321 },
    radio: { frequency: 910_525_000, bandwidth: 62_500, spreading_factor: 7, coding_rate: 5, tx_power: 17 },
    mesh: { path_hash_mode: 1 },
    web: { jwt_secret: "SECRET-web" },
    mqtt_brokers: { brokers: [{ host: "mqtt.example.com", username: "SECRET-user", password: "SECRET-pass" }] },
  },
};
const HW = { success: true, data: { cpu: { usage_percent: 12 }, memory: { usage_percent: 44 }, disk: { usage_percent: 30 }, system: { uptime: 90_000 }, temperatures: { other: 50, cpu_thermal: 41.2 } } };

test("a snapshot keeps the health fields and none of the repeater's configuration secrets or location", () => {
  const s = parseOpenHop(STATS, HW);
  assert.equal(s.node_name, "TEST.Repeater");
  assert.equal(s.pubkey, K("a"));
  assert.equal(s.noise_floor_dbm, -112.5);
  assert.equal(s.temp_c, 41.2);
  assert.equal(s.path_hash_bytes, 2);
  assert.equal(s.system_uptime_s, 90_000);
  const stored = JSON.stringify(s);
  assert.doesNotMatch(stored, /SECRET/);
  assert.doesNotMatch(stored, /mqtt|latitude|longitude|40\.1|86\.6/);
});

test("only nodes heard with no relay count as neighbors, and it is not its own neighbor", () => {
  const s = parseOpenHop(STATS, HW);
  assert.deepEqual(s.neighbors.map((n) => n.pubkey), [K("b"), K("d")]);
  assert.equal(s.heard_total, 3);
  assert.equal(s.neighbors[0]!.name, "Near Repeater", "control characters are dropped");
  assert.equal(s.neighbors[0]!.last_seen_ms, 1_800_000_600_000);
  assert.equal(s.neighbors[1]!.rssi, null, "0 dBm means no reading");
});

test("a repeater without hardware stats still parses; something else entirely does not", () => {
  const s = parseOpenHop(STATS, null);
  assert.equal(s.system_uptime_s, null);
  assert.equal(s.cpu_pct, null);
  for (const bad of [null, "hi", [], {}, { error: "boom" }]) assert.throws(() => parseOpenHop(bad, null), OpenHopError);
});

test("addresses are reduced to scheme, host and port, and anything more is refused", () => {
  assert.equal(normalizeBaseUrl("100.64.0.10:8000"), "http://100.64.0.10:8000");
  assert.equal(normalizeBaseUrl(" http://pi.example:8000/ "), "http://pi.example:8000");
  assert.equal(normalizeBaseUrl("https://pi.example"), "https://pi.example");
  for (const bad of ["", "ftp://x", "file:///etc/passwd", "http://u:p@host", "http://host/api", "http://host/?a=1", "http://"]) assert.equal(normalizeBaseUrl(bad), null, bad);
});

test("polling sends the token as a header on GETs only, and never follows a redirect", async () => {
  const seen: string[] = [];
  let mode: "ok" | "auth" | "redirect" | "html" = "ok";
  const srv = createServer((req: IncomingMessage, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers["x-api-key"]}`);
    if (mode === "auth") { res.writeHead(401).end("{}"); return; }
    if (mode === "redirect") { res.writeHead(302, { location: "http://127.0.0.1:1/elsewhere" }).end(); return; }
    if (mode === "html") { res.end("<html>"); return; }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url === "/api/stats" ? STATS : HW));
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    assert.equal((await pollOpenHop(base, "tok")).version, "1.1.5");
    assert.deepEqual(seen, ["GET /api/stats tok", "GET /api/hardware_stats tok"]);
    const kindOf = (p: Promise<unknown>) => p.then(() => "none", (e: OpenHopError) => e.kind);
    mode = "auth"; assert.equal(await kindOf(pollOpenHop(base, "tok")), "auth");
    mode = "redirect"; assert.equal(await kindOf(pollOpenHop(base, "tok")), "unreachable");
    mode = "html"; assert.equal(await kindOf(pollOpenHop(base, "tok")), "bad_reply");
  } finally { srv.closeAllConnections(); srv.close(); }
  const refused = await pollOpenHop(base, "tok-in-error").catch((e: OpenHopError) => e);
  assert.ok(refused instanceof OpenHopError && refused.kind === "unreachable");
  assert.doesNotMatch(refused.message, /tok-in-error|127\.0\.0\.1/, "errors never carry the token or address");
});

const T0 = 1_800_000_000_000;
const snap = (over: Partial<OpenHopSnapshot> = {}): OpenHopSnapshot => ({ ...parseOpenHop(STATS, HW), ...over });
const prev = (over: Partial<PrevStatus> = {}): PrevStatus => ({ state: "up", stateSinceMs: T0 - 1e6, lastOkMs: T0, failCount: 0, snapshot: snap(), ...over });
const fail = (kind: "unreachable" | "auth" = "unreachable") => ({ ok: false as const, kind, message: "no answer (timed out)" });

test("it takes several failed checks to count as down, and only the first one says so", () => {
  let p = prev();
  const log: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const n = stepRepeater(p, fail(), T0 + i * 60_000, 3);
    log.push(`${n.state}:${n.events.map((e) => e.kind).join()}`);
    p = { ...p, ...n };
  }
  assert.deepEqual(log, ["up:", "up:", "down:down", "down:", "down:"]);
  const back = stepRepeater(p, { ok: true, snapshot: snap({ service_uptime_s: 5360, system_uptime_s: 90_360 }) }, T0 + 6 * 60_000, 3);
  assert.equal(back.state, "up");
  assert.deepEqual(back.events, [{ kind: "up", detail: "Answering again after 6 minutes" }]);
});

test("a reboot is told apart from OpenHop restarting, and is noticed after a long outage", () => {
  const at = T0 + 60_000;
  const step = (sys: number, svc: number, p = prev(), now = at) => stepRepeater(p, { ok: true, snapshot: snap({ system_uptime_s: sys, service_uptime_s: svc }) }, now, 3).events.map((e) => e.kind);
  assert.deepEqual(step(90_060, 5060), [], "still running");
  assert.deepEqual(step(90_000, 5000), [], "a little clock difference is not a restart");
  assert.deepEqual(step(90_060, 20), ["restart"]);
  assert.deepEqual(step(30, 10), ["reboot"], "one event, not two");
  // Up 10 min, then gone 2 h, now up 90 min: more uptime than before, but not the same run.
  const p = prev({ state: "down", snapshot: snap({ system_uptime_s: 600, service_uptime_s: 590 }) });
  assert.deepEqual(step(5400, 5390, p, T0 + 7_200_000), ["up", "reboot"]);
  assert.equal(restarted(null, 5, 60), false);
});

test("a refused token is its own state, not an outage", () => {
  const n = stepRepeater(prev(), fail("auth"), T0 + 60_000, 3);
  assert.equal(n.state, "auth");
  assert.deepEqual(n.events.map((e) => e.kind), ["auth"]);
  assert.deepEqual(stepRepeater({ ...prev(), ...n }, fail("auth"), T0 + 120_000, 3).events, []);
});

test("alerts say what HopWatch knows, and stay quiet for a repeater that never answered", () => {
  const down = stepRepeater(prev({ failCount: 2 }), fail(), T0 + 180_000, 3).events;
  const a = alertText("Test Hill", down, true)!;
  assert.equal(a.title, "HopWatch can't reach Test Hill");
  assert.match(a.body, /3 checks in a row failed: no answer \(timed out\)\./);
  assert.match(a.body, /network or VPN/);
  assert.equal(alertText("Test Hill", down, false), null);
  assert.equal(alertText("Test Hill", [], true), null);
});

test("samples hold the change since the last check, and nothing across a restart", () => {
  const stored = { ...prev(), lastPollMs: T0 };
  const s = sampleFrom(stored, snap({ rx_count: 1010, forwarded_count: 404, tx_airtime_ms: 60_600, rx_airtime_ms: 243_000, service_uptime_s: 5060 }), T0 + 60_000);
  assert.equal(s.rx_delta, 10);
  assert.equal(s.rx_per_hour, 600);
  assert.equal(s.forwarded_delta, 4);
  assert.equal(s.tx_air_pct, 1);
  assert.equal(s.rx_air_pct, 5);
  const r = sampleFrom(stored, snap({ rx_count: 1200, service_uptime_s: 30 }), T0 + 60_000);
  assert.equal(r.rx_delta, null);
  assert.equal(r.tx_air_pct, null);
  assert.equal(sampleFrom({ ...stored, lastOkMs: null, snapshot: null }, snap(), T0).rx_delta, null);
  assert.equal(counterDelta(5, 3), null);
});

test("settings are forced into range", () => {
  assert.deepEqual(repeaterSettings(undefined), { poll_seconds: 60, down_after: 3, alerts: true, history_days: 90 });
  assert.deepEqual(repeaterSettings({ poll_seconds: 1, down_after: "999", alerts: false, history_days: "x" }), { poll_seconds: 30, down_after: 60, alerts: false, history_days: 90 });
  assert.equal(fmtSpan(90 * 60_000), "1 h 30 min");
});

test("the public view leaves out the address, errors, software version and radio setup", () => {
  const row = { id: "t", name: "T", enabled: true, base_url: "http://10.0.0.9:8000", state: "down", state_since: null, last_poll_at: null, last_ok_at: null, last_error: "no answer", snapshot: snap(), neighbor_count: 2, hour: { rx: 1, forwarded: 1, tx_air_pct: 1, rx_air_pct: 1 } } as RepeaterOverview;
  const out = JSON.stringify(publicRepeater(row));
  assert.doesNotMatch(out, /10\.0\.0\.9|no answer|tx_power|version|base_url|last_error/);
  assert.equal(publicEvent({ at: "", kind: "down", detail: "3 checks in a row failed: connection refused" }).detail, "3 checks in a row failed");
  for (const f of ["src/app/api/v1/mc/repeaters/route.ts", "src/app/api/v1/mc/repeaters/[id]/route.ts"]) assert.match(read(f), /publicRepeater/);
});

test("nothing but the read-only client talks to a repeater, and it only ever GETs", () => {
  const client = read("src/meshcore/openhop.ts");
  assert.deepEqual([...client.matchAll(/method: "([A-Z]+)"/g)].map((m) => m[1]), ["GET"]);
  assert.match(client, /OPENHOP_READ_PATHS = \["\/api\/stats", "\/api\/hardware_stats"\] as const/);
  const walk = (d: string): string[] => readdirSync(d).flatMap((e) => { const p = `${d}/${e}`; return statSync(p).isDirectory() ? walk(p) : [p]; });
  const root = new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const users = walk(decodeURIComponent(root)).filter((f) => /\.tsx?$/.test(f) && /x-api-key|getRepeaterTargets\(|getRepeaterToken\(/.test(readFileSync(f, "utf8"))).map((f) => f.split("/src/")[1]).sort();
  assert.deepEqual(users, ["app/api/v1/admin/meshcore/repeaters/route.ts", "db/mcrepeater.ts", "meshcore/openhop.ts", "worker/mcrepeaters.ts"]);
});

test("the repeater token is encrypted on save, on restore and by the plaintext sweep", () => {
  assert.match(read("src/db/mcrepeater.ts"), /encryptSecret\(r\.token\)/);
  assert.match(read("src/db/configbackup.ts"), /encryptSecret\(String\(m\.token_enc/);
  assert.match(read("src/db/appsettings.ts"), /UPDATE mc_repeater SET token_enc=\?/);
  assert.doesNotMatch(read("src/app/api/v1/admin/meshcore/repeaters/route.ts").split("export async function POST")[0]!, /token_enc|getRepeaterToken\(/);
});
