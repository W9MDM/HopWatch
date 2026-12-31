// Time ranges, buckets and the reply shape of the MeshCore dashboard. No database or server imports:
// the browser component uses this file too.
import type { RepeaterEventKind, RepeaterState } from "./repeaterstate.ts";

export const DASH_RANGES = [
  { hours: 24, label: "24 hours", bucket_s: 900 },
  { hours: 168, label: "7 days", bucket_s: 2 * 3600 },
  { hours: 720, label: "30 days", bucket_s: 6 * 3600 },
] as const;
export type DashRange = (typeof DASH_RANGES)[number];
export const dashRange = (v: unknown): DashRange => DASH_RANGES.find((r) => r.hours === Number(v)) ?? DASH_RANGES[0];

/** "ours": first heard by our own stations. "all": new to every CoreScope we follow, wherever it is. */
export type DashScope = "ours" | "all";
export const dashScope = (v: unknown): DashScope => (v === "all" ? "all" : "ours");

/** Bucket start times (epoch seconds) covering the range, the last one still filling up. */
export function bucketStarts(nowMs: number, r: DashRange): number[] {
  const last = Math.floor(nowMs / 1000 / r.bucket_s) * r.bucket_s;
  const n = Math.round((r.hours * 3600) / r.bucket_s);
  return Array.from({ length: n + 1 }, (_, i) => last - (n - i) * r.bucket_s);
}

/** A bucket's count as an hourly rate. The bucket still filling up is divided by the time it has had,
 * and left out until a third of it has passed, when a rate would mostly be noise. */
export function perHour(count: number, startS: number, bucketS: number, nowMs: number): number | null {
  const had = Math.min(bucketS, nowMs / 1000 - startS);
  return had < bucketS / 3 ? null : (count * 3600) / had;
}

export interface DashSeries { key: string; label: string; v: (number | null)[] }
export interface DashNode {
  pubkey: string; name: string | null; role: string; first: string;
  /** Who heard it: our stations, or the networks that list it. */
  where: string;
  /** Fewest relays between it and one of our stations. Null when unknown or not ours. */
  hops: number | null;
}
export interface DashNewNodes { total: number; rows: DashNode[] }
export interface DashRepeater {
  id: string; key: string; name: string; state: RepeaterState; last_ok_at: string | null; uptime_s: number | null; noise: number | null;
  neighbors: number; cpu: number | null; mem: number | null; disk: number | null; temp: number | null;
  heard: number | null; repeated: number | null; dropped: number | null; bad: number | null; tx: number | null; rx: number | null;
}
export interface DashStation {
  key: string; name: string; last_heard_at: string | null; copies: number; direct: number;
  reported_at: string | null; model: string | null; uptime_s: number | null; battery_mv: number | null; noise: number | null;
}
export interface DashReception { id: number; at: string; type: string; from: string | null; via: string | null; station: string; snr: number | null; hops: number | null }
export interface DashEvent { id: number; at: string; repeater: string; kind: RepeaterEventKind; detail: string }

export const CHART_KEYS = ["heard", "repeated", "noise", "bad", "tx", "rx", "temp"] as const;
export type ChartKey = (typeof CHART_KEYS)[number];

export interface DashData {
  build: string; generated_ms: number; hours: number; scope: DashScope; saving: boolean;
  t: number[];
  /** Stable order, so a repeater or station keeps its color whatever the range. */
  entities: { key: string; label: string }[];
  charts: Record<ChartKey, DashSeries[]>;
  types: { name: string; n: number }[];
  totals: { packets: number; copies: number; nodes_heard: number; known_nodes: number; known_repeaters: number };
  new_repeaters: DashNewNodes; new_nodes: DashNewNodes;
  repeaters: DashRepeater[]; stations: DashStation[]; receptions: DashReception[]; events: DashEvent[];
}
