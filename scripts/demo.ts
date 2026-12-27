// `npm run demo`: fill an EMPTY database with a made-up mesh so HopWatch can be tried without a
// radio or an MQTT broker.
//
//   npm run demo                  three days of history, then exit
//   npm run demo -- --days=7      more history (the README screenshots use 7), slower
//   npm run demo -- --live        ...then keep generating traffic, so the live map moves
//
// Flags, not env vars or settings (Rule 1): nothing here outlives the command. It never opens an
// MQTT or radio connection. The packets go through the real ingest pipeline and the real worker jobs.
import { closePool, getPool, query } from "../src/db/client.ts";
import { effectiveConfig } from "../src/db/appsettings.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { applyEnvelope, processEnvelope, type LiveEvt } from "../src/ingest/pipeline.ts";
import {
  buildNodes, buildTraffic, DEMO_BROKER_ID, DEMO_ID_BASE, makeRadio, makeRng, neighborEvents, receive,
  type DemoEvent, type DemoReception,
} from "../src/demo/mesh.ts";
import { materializeDirectRoster, runDailyRollups, runHourlyRollups } from "../src/worker/rollups.ts";
import { runRetention } from "../src/worker/retention.ts";
import { updateBaselines } from "../src/worker/tropo.ts";
import { computeHealthScore } from "../src/worker/health.ts";
import { updateRecords } from "../src/worker/records.ts";
import { computeMessageReach } from "../src/worker/msgreach.ts";
import { runMobility } from "../src/worker/mobility.ts";
import { updateSpamScores } from "../src/worker/spam.ts";
import { updateRelays } from "../src/worker/integrity.ts";
import { computeBatteryForecasts } from "../src/worker/battery.ts";
import { computeResilience } from "../src/worker/resilience.ts";
import { estimatePositions } from "../src/worker/position.ts";

const SEED = 7;
const DAY_MS = 86_400_000;
const BATCH = 200;

function parseArgs(argv: string[]): { days: number; live: boolean } {
  let days = 3, live = false;
  for (const a of argv) {
    const m = /^--days=(\d+)$/.exec(a);
    if (m) days = Math.max(1, Math.min(30, Number(m[1])));
    else if (a === "--live") live = true;
    else throw new Error(`unknown option ${a} (use --days=N and --live)`);
  }
  return { days, live };
}

/** Never mix invented nodes into a real observatory. Returns true when demo data is already loaded. */
async function checkDatabase(): Promise<boolean> {
  const [n] = await query<{ total: number; demo: number }>(
    `SELECT COUNT(*) AS total, COALESCE(SUM(node_id BETWEEN ? AND ?), 0) AS demo FROM nodes`,
    [DEMO_ID_BASE, DEMO_ID_BASE + 0xff],
  );
  const [p] = await query<{ c: number }>(`SELECT COUNT(*) AS c FROM (SELECT 1 FROM packets LIMIT 1) x`);
  const total = Number(n?.total ?? 0), demo = Number(n?.demo ?? 0);
  if (total !== demo || (Number(p?.c ?? 0) > 0 && demo === 0)) {
    throw new Error("this database already holds real mesh data. Point HopWatch at an empty database to load the demo.");
  }
  return demo > 0;
}

const metaFor = (r: DemoReception, windowSeconds: number) => ({ brokerId: DEMO_BROKER_ID, rawTopic: r.rawTopic, windowSeconds });

async function load(rows: DemoReception[], windowSeconds: number): Promise<void> {
  const conn = await getPool().getConnection();
  const discard: LiveEvt[] = []; // history must not replay on the live map
  try {
    for (let i = 0; i < rows.length; i += BATCH) {
      await conn.beginTransaction();
      for (const r of rows.slice(i, i + BATCH)) await applyEnvelope(conn, r.env, metaFor(r, windowSeconds), discard);
      await conn.commit();
      discard.length = 0;
      if ((i / BATCH) % 25 === 0) process.stdout.write(`\r  ${Math.round((i / rows.length) * 100)}% of ${rows.length} receptions`);
    }
    process.stdout.write(`\r  100% of ${rows.length} receptions\n`);
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/** The worker jobs that only read the database, once, so every page has something to show. */
async function runJobs(): Promise<void> {
  const cfg = await effectiveConfig();
  while ((await runHourlyRollups()) > 0) { /* folds up to 72 hours per call */ }
  await materializeDirectRoster();
  await runDailyRollups(cfg);
  await updateBaselines(cfg);
  await computeHealthScore(cfg);
  await updateRecords();
  while ((await computeMessageReach()) > 0) { /* bounded batch per call */ }
  await runMobility(cfg);
  await updateSpamScores(cfg);
  await updateRelays();
  await computeBatteryForecasts();
  await computeResilience(cfg);
  await estimatePositions(cfg);
}

async function runLive(windowSeconds: number): Promise<void> {
  const nodes = buildNodes(SEED), radio = makeRadio(SEED), rng = makeRng(Date.now() >>> 0);
  console.log("[demo] live traffic running, press Ctrl+C to stop");
  const cfg = await effectiveConfig();
  let stop = false, refreshed = Date.now();
  process.on("SIGINT", () => { stop = true; });
  process.on("SIGTERM", () => { stop = true; });
  // Replay a day of the generated schedule at 20x, restamped to now: the right mix of packet types
  // at a rate worth watching.
  while (!stop) {
    const end = Date.now();
    const day: DemoEvent[] = buildTraffic({ nodes, startMs: end - DAY_MS, endMs: end, seed: Math.floor(rng() * 1e9) });
    for (const e of day) {
      if (stop) break;
      const now = Date.now();
      for (const r of receive({ ...e, atMs: now }, nodes, radio, rng)) {
        r.env.packet.rxTimeMs = Math.min(r.atMs, now + 5000);
        await processEnvelope(r.env, metaFor(r, windowSeconds));
      }
      // What the worker would keep doing: without it the health badge goes stale after a while.
      if (Date.now() - refreshed > 5 * 60_000) {
        refreshed = Date.now();
        await runHourlyRollups();
        await materializeDirectRoster();
        await computeHealthScore(cfg);
      }
      await new Promise((r) => setTimeout(r, 400 + rng() * 1200));
    }
  }
}

async function main(): Promise<void> {
  const { days, live } = parseArgs(process.argv.slice(2));
  await runMigrations();
  const loaded = await checkDatabase();
  const windowSeconds = (await effectiveConfig()).ingest.idempotency_window_seconds;

  if (loaded) {
    console.log("[demo] demo data is already loaded");
  } else {
    const nodes = buildNodes(SEED), radio = makeRadio(SEED), rng = makeRng(SEED + 1);
    const endMs = Date.now(), startMs = endMs - days * DAY_MS;
    console.log(`[demo] ${nodes.length} made-up nodes, ${days} day(s) of traffic`);
    await runRetention(); // creates today's partitions before anything is written
    const events = buildTraffic({ nodes, startMs, endMs, seed: SEED });
    const rows = events.flatMap((e) => receive(e, nodes, radio, rng));
    for (let t = endMs - 12 * 3_600_000; t < endMs; t += 6 * 3_600_000) {
      for (const e of neighborEvents(nodes, radio, rng, t)) rows.push(...receive(e, nodes, radio, rng));
    }
    rows.sort((a, b) => a.atMs - b.atMs);
    await load(rows.filter((r) => r.atMs < endMs), windowSeconds);
    console.log("[demo] running the worker jobs");
    await runJobs();
    console.log("[demo] done. Start the web app with `npm run dev` and open http://localhost:3000");
  }
  if (live) await runLive(windowSeconds);
}

main()
  .catch((e) => { console.error(`[demo] ${(e as Error).message}`); process.exitCode = 1; })
  .finally(() => closePool());
