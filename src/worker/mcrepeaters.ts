import type { HopWatchConfig } from "../config/schema.ts";
import { getRepeaterStatuses, getRepeaterTargets, storeRepeaterPoll, type RepeaterSample, type RepeaterTarget, type StoredStatus } from "../db/mcrepeater.ts";
import { OpenHopError, pollOpenHop, type OpenHopSnapshot } from "../meshcore/openhop.ts";
import { alertText, counterDelta, restarted, stepRepeater, type PollOutcome } from "../meshcore/repeaterstate.ts";
import { repeaterSettingsOf } from "../meshcore/repeatersettings.ts";
import { notifyOps } from "./opsalert.ts";

// Polls each attached MeshCore repeater (OpenHop) for its own health. Read-only: it never asks a
// repeater to transmit or change anything (see src/meshcore/openhop.ts). Alerts go to Discord and the
// other operational targets, never onto a mesh.

/** What to record for a good poll: gauges as they are, counters as the change since the last one. */
export function sampleFrom(prev: StoredStatus, snap: OpenHopSnapshot, nowMs: number): RepeaterSample {
  const p = prev.snapshot;
  const elapsedMs = prev.lastOkMs === null ? 0 : nowMs - prev.lastOkMs;
  // A restart resets the counters, so the change across it means nothing.
  const same = p !== null && elapsedMs > 0 && !restarted(p.service_uptime_s, snap.service_uptime_s, elapsedMs / 1000);
  const d = (k: "rx_count" | "forwarded_count" | "dropped_count" | "crc_error_count" | "tx_airtime_ms" | "rx_airtime_ms") => (same ? counterDelta(p![k], snap[k]) : null);
  const rx = d("rx_count");
  const pct = (ms: number | null) => (ms === null ? null : Math.min(100, (ms / elapsedMs) * 100));
  return {
    noise_floor_dbm: snap.noise_floor_dbm, tx_air_pct: pct(d("tx_airtime_ms")), rx_air_pct: pct(d("rx_airtime_ms")),
    rx_delta: rx, rx_per_hour: rx === null ? null : (rx * 3_600_000) / elapsedMs, forwarded_delta: d("forwarded_count"), dropped_delta: d("dropped_count"), crc_error_delta: d("crc_error_count"),
    cpu_pct: snap.cpu_pct, mem_pct: snap.mem_pct, disk_pct: snap.disk_pct, temp_c: snap.temp_c, neighbor_count: snap.neighbors.length,
  };
}

async function pollOne(cfg: HopWatchConfig, t: RepeaterTarget, prev: StoredStatus): Promise<void> {
  const s = repeaterSettingsOf(cfg);
  let out: PollOutcome;
  try {
    out = { ok: true, snapshot: await pollOpenHop(t.base_url, t.token) };
  } catch (e) {
    out = e instanceof OpenHopError ? { ok: false, kind: e.kind, message: e.message } : { ok: false, kind: "bad_reply", message: "unexpected error" };
  }
  const now = Date.now();
  const next = stepRepeater(prev, out, now, s.down_after);
  const alert = s.alerts ? alertText(t.name, next.events, prev.lastOkMs !== null) : null;
  let sent = 0;
  if (alert) {
    try { sent = await notifyOps(cfg, alert); } catch (e) { console.error(`[worker] repeater alert failed: ${(e as Error).message}`); }
  }
  for (const e of next.events) console.log(`[worker] MeshCore repeater ${t.id}: ${e.kind}: ${e.detail}`);
  await storeRepeaterPoll(t.id, now, next, out.ok ? out.snapshot : null, out.ok ? sampleFrom(prev, out.snapshot, now) : null, sent > 0);
}

/** Poll every repeater that is due. Called every 15 s; each repeater keeps its own schedule. Returns
 * how many were polled. One slow or broken repeater never holds up the others. */
export async function pollRepeaters(cfg: HopWatchConfig): Promise<number> {
  if (!cfg.meshcore.enabled) return 0;
  const targets = await getRepeaterTargets();
  if (targets.length === 0) return 0;
  const statuses = await getRepeaterStatuses();
  const everyMs = repeaterSettingsOf(cfg).poll_seconds * 1000;
  const now = Date.now();
  const fresh: StoredStatus = { state: "unknown", stateSinceMs: now, lastPollMs: null, lastOkMs: null, failCount: 0, snapshot: null };
  // 5 s of slack, so a 60 s schedule on a 15 s tick does not drift to 75 s.
  const due = targets.filter((t) => { const last = statuses.get(t.id)?.lastPollMs; return last == null || now - last >= everyMs - 5000; });
  await Promise.all(due.map((t) => pollOne(cfg, t, statuses.get(t.id) ?? fresh).catch((e) => console.error(`[worker] MeshCore repeater ${t.id} poll failed: ${(e as Error).message}`))));
  return due.length;
}
