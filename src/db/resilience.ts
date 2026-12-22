import { query } from "./client.ts";

// Read side of mesh resilience (/graph/resilience). Written by src/worker/resilience.ts.

export interface CriticalRelay { node_id: number; name: string | null; role: string | null; degree: number; betweenness: number; stranded: number }
export interface ClusterSummary { id: number; size: number; label: string | null; label_node: number; bridges: number; members: number[] }
export interface ClusterLink { a: number; b: number; edges: number; via: { node_id: number; name: string | null }[] }
export interface ResilienceSnapshot {
  computed_at: string;
  window_days: number;
  nodes: number;
  edges: number;
  components: number;
  largest: number;
  cut_nodes: number;
  critical: CriticalRelay[];
  curves: { removed_max: number; targeted: number[]; random: number[] };
  extra: { islands?: number; singletons?: number; clusters?: ClusterSummary[]; cluster_links?: ClusterLink[]; modularity?: number } | null;
}

const parse = <T>(s: unknown, fallback: T): T => {
  try { return typeof s === "string" ? (JSON.parse(s) as T) : fallback; } catch { return fallback; }
};

export async function latestResilience(): Promise<ResilienceSnapshot | null> {
  const [row] = await query<Record<string, unknown>>(`SELECT * FROM mesh_resilience ORDER BY id DESC LIMIT 1`);
  if (!row) return null;
  return {
    computed_at: String(row.computed_at),
    window_days: Number(row.window_days),
    nodes: Number(row.nodes),
    edges: Number(row.edges),
    components: Number(row.components),
    largest: Number(row.largest),
    cut_nodes: Number(row.cut_nodes),
    critical: parse<CriticalRelay[]>(row.critical, []),
    curves: parse(row.curves, { removed_max: 0, targeted: [], random: [] }),
    extra: parse(row.extra, null),
  };
}

/** Recent trend of the headline numbers (oldest first). */
export async function resilienceHistory(limit = 96): Promise<{ computed_at: string; nodes: number; largest: number; cut_nodes: number }[]> {
  const rows = await query<{ computed_at: string; nodes: number; largest: number; cut_nodes: number }>(
    `SELECT computed_at, nodes, largest, cut_nodes FROM mesh_resilience ORDER BY id DESC LIMIT ${Math.min(Math.max(1, limit), 500)}`,
  );
  return rows.reverse().map((r) => ({ computed_at: String(r.computed_at), nodes: Number(r.nodes), largest: Number(r.largest), cut_nodes: Number(r.cut_nodes) }));
}

/** GPS positions (node_positions only, never estimates) for the cluster map. */
export async function positionsFor(ids: number[]): Promise<Map<number, { lat: number; lon: number }>> {
  const out = new Map<number, { lat: number; lon: number }>();
  const uniq = [...new Set(ids)].slice(0, 5000);
  if (!uniq.length) return out;
  const rows = await query<{ node_id: number; latitude: number; longitude: number }>(
    `SELECT p.node_id, p.latitude, p.longitude FROM node_positions p
       JOIN nodes n ON n.node_id = p.node_id
      WHERE p.node_id IN (${uniq.map(() => "?").join(",")})
        AND (n.position_ignored = 0 OR n.position_ignored IS NULL)`,
    uniq,
  );
  for (const r of rows) {
    const lat = Number(r.latitude), lon = Number(r.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    out.set(Number(r.node_id), { lat, lon });
  }
  return out;
}

export async function namesFor(ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const uniq = [...new Set(ids)].slice(0, 5000);
  if (!uniq.length) return out;
  const rows = await query<{ node_id: number; long_name: string | null; short_name: string | null }>(
    `SELECT node_id, long_name, short_name FROM nodes WHERE node_id IN (${uniq.map(() => "?").join(",")})`,
    uniq,
  );
  for (const r of rows) { const n = r.long_name || r.short_name; if (n) out.set(Number(r.node_id), n); }
  return out;
}
