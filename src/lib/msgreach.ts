// Pure helpers for message reachability (/messages/reach). No DB access, unit-tested.

/** Reach buckets shown on the distribution bar: how many RF gateways heard a message. */
export const REACH_BUCKETS = [
  { label: "0", min: 0, max: 0 },
  { label: "1", min: 1, max: 1 },
  { label: "2", min: 2, max: 2 },
  { label: "3-4", min: 3, max: 4 },
  { label: "5-9", min: 5, max: 9 },
  { label: "10+", min: 10, max: Number.POSITIVE_INFINITY },
] as const;

export function reachBucket(gateways: number): number {
  const i = REACH_BUCKETS.findIndex((b) => gateways >= b.min && gateways <= b.max);
  return i < 0 ? 0 : i;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

export interface ReachSummary {
  messages: number;
  median: number | null;
  mean: number | null;
  /** Share of messages no RF gateway heard (only the sender's own uplink, or MQTT). */
  unheardPct: number | null;
  /** Share heard by two or more gateways: the message got off the sender's own patch. */
  multiPct: number | null;
  buckets: number[];
}

export function summarize(gateways: number[]): ReachSummary {
  const n = gateways.length;
  const buckets: number[] = REACH_BUCKETS.map(() => 0);
  for (const g of gateways) {
    const i = reachBucket(g);
    buckets[i] = (buckets[i] ?? 0) + 1;
  }
  if (!n) return { messages: 0, median: null, mean: null, unheardPct: null, multiPct: null, buckets };
  const sum = gateways.reduce((a, b) => a + b, 0);
  return {
    messages: n,
    median: median(gateways),
    mean: sum / n,
    unheardPct: (gateways.filter((g) => g === 0).length / n) * 100,
    multiPct: (gateways.filter((g) => g >= 2).length / n) * 100,
    buckets,
  };
}

/**
 * Bucket per-message reach into local calendar days (Rule 10: stored UTC, shown in the server's
 * zone). Returns days oldest first with message count and median reach.
 */
export function dailyReach(rows: { observed_at: string; gateways: number }[], zone: string): { day: string; messages: number; median: number | null }[] {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const by = new Map<string, number[]>();
  for (const r of rows) {
    const t = new Date(String(r.observed_at).replace(" ", "T") + (String(r.observed_at).endsWith("Z") ? "" : "Z"));
    if (!Number.isFinite(t.getTime())) continue;
    const day = fmt.format(t);
    const list = by.get(day) ?? [];
    list.push(Number(r.gateways));
    by.set(day, list);
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, messages: v.length, median: median(v) }));
}
