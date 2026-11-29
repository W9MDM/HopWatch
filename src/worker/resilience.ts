import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import type { HopWatchConfig } from "../config/schema.ts";
import { buildGraph, edgeCount, components, cutNodes, betweenness, failureCurve, randomFailureCurve, louvain } from "../lib/resilience.ts";

// Mesh resilience snapshot (slow loop). Builds the zero-hop RF link graph over the last
// analytics.resilience.window_days and stores critical relays + failure curves in mesh_resilience.
//
// Edges (Rule 4, zero-hop only):
//   - gateway_node_link with a direct reception in the window: the gateway (its owner node when one
//     is recorded) heard the node over a single RF hop.
//   - node_neighbor (NeighborInfo) updated in the window: the node reports hearing that neighbor.
// MQTT is not an RF path, so two gateways that only meet on a broker are NOT connected here.

const KEEP_SNAPSHOTS = 96;          // two days at the 30 min cadence
const CRITICAL_TOP = 60;
const CLUSTER_MIN = 3;               // smaller groups are noise, not a sub-mesh
const CLUSTER_TOP = 24;
const MEMBER_CAP = 800;
const SIM_MAX_FRACTION = 0.2;       // simulate removing up to 20% of nodes

export interface CriticalRelay { node_id: number; name: string | null; role: string | null; degree: number; betweenness: number; stranded: number }

export async function computeResilience(cfg: HopWatchConfig): Promise<boolean> {
  const r = cfg.analytics.resilience;
  if (!r.enabled) return false;
  const since = toMysqlUtc(new Date(Date.now() - r.window_days * 86_400_000));

  const [gw, nb] = await Promise.all([
    query<{ a: number; b: number }>(
      `SELECT COALESCE(g.owner_node_id, l.gateway_id) AS a, l.node_id AS b
       FROM gateway_node_link l LEFT JOIN gateways g ON g.gateway_id = l.gateway_id
       WHERE l.direct_count > 0 AND l.last_direct_at >= ?`,
      [since],
    ),
    query<{ a: number; b: number }>(
      `SELECT node_id AS a, neighbor_id AS b FROM node_neighbor WHERE updated_at >= ?`,
      [since],
    ),
  ]);
  const adj = buildGraph([...gw, ...nb].map((e) => [Number(e.a) >>> 0, Number(e.b) >>> 0] as [number, number]));
  const comps = components(adj);
  const cut = cutNodes(adj);
  const bc = betweenness(adj);

  // Rank: nodes that strand others first (by how many), then by share of shortest paths.
  const ranked = [...adj.keys()]
    .map((v) => ({ v, stranded: cut.get(v) ?? 0, b: bc.get(v) ?? 0 }))
    .filter((x) => x.stranded > 0 || x.b > 0)
    .sort((x, y) => y.stranded - x.stranded || y.b - x.b)
    .slice(0, CRITICAL_TOP);
  // Sub-meshes: Louvain communities of the same graph. A cluster's label is its busiest member
  // (highest path share); links between clusters count the RF edges that cross and name the nodes
  // on each side of the crossing, so the page can say where two sub-meshes actually touch.
  const { community, modularity } = louvain(adj);
  const groups = new Map<number, number[]>();
  for (const [v, c] of community) { const g = groups.get(c) ?? []; g.push(v); groups.set(c, g); }
  const kept = [...groups.entries()].filter(([, g]) => g.length >= CLUSTER_MIN).slice(0, CLUSTER_TOP);
  const keptIds = new Set(kept.map(([c]) => c));
  const crossing = new Map<string, { a: number; b: number; edges: number; via: Set<number> }>();
  const bridgesOf = new Map<number, number>();
  for (const [v, set] of adj) {
    const cv = community.get(v)!;
    for (const w of set) {
      const cw = community.get(w)!;
      if (cv === cw || v > w) continue;
      bridgesOf.set(cv, (bridgesOf.get(cv) ?? 0) + 1);
      bridgesOf.set(cw, (bridgesOf.get(cw) ?? 0) + 1);
      if (!keptIds.has(cv) || !keptIds.has(cw)) continue;
      const [a, b] = cv < cw ? [cv, cw] : [cw, cv];
      const key = `${a}:${b}`;
      const e = crossing.get(key) ?? { a, b, edges: 0, via: new Set<number>() };
      e.edges++; e.via.add(v); e.via.add(w);
      crossing.set(key, e);
    }
  }
  const labelIds = kept.map(([, g]) => g.reduce((best, v) => ((bc.get(v) ?? 0) > (bc.get(best) ?? 0) ? v : best), g[0]!));
  const ids = [...new Set([...ranked.map((x) => x.v), ...labelIds, ...[...crossing.values()].flatMap((e) => [...e.via].slice(0, 6))])];
  const meta = new Map<number, { name: string | null; role: string | null }>();
  if (ids.length) {
    const rows = await query<{ node_id: number; long_name: string | null; short_name: string | null; role: string | null }>(
      `SELECT node_id, long_name, short_name, role FROM nodes WHERE node_id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
    for (const row of rows) meta.set(Number(row.node_id), { name: row.long_name || row.short_name, role: row.role });
  }
  const critical: CriticalRelay[] = ranked.map((x) => ({
    node_id: x.v,
    name: meta.get(x.v)?.name ?? null,
    role: meta.get(x.v)?.role ?? null,
    degree: adj.get(x.v)?.size ?? 0,
    betweenness: x.b,
    stranded: x.stranded,
  }));

  // Failure simulation: targeted (highest betweenness first) vs random, up to 20% of nodes.
  const k = Math.max(1, Math.floor(adj.size * SIM_MAX_FRACTION));
  const byBc = [...bc.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v).slice(0, k);
  const curves = {
    removed_max: k,
    targeted: failureCurve(adj, byBc).map((x) => Math.round(x * 1000) / 1000),
    random: randomFailureCurve(adj, k, 10).map((x) => Math.round(x * 1000) / 1000),
  };
  const nameOf = (v: number) => meta.get(v)?.name ?? null;
  const clusters = kept.map(([c, g], i) => ({
    id: c,
    size: g.length,
    label: nameOf(labelIds[i]!),
    label_node: labelIds[i]!,
    bridges: bridgesOf.get(c) ?? 0,
    members: [...g].sort((x, y) => x - y).slice(0, MEMBER_CAP),
  }));
  const clusterLinks = [...crossing.values()]
    .sort((x, y) => y.edges - x.edges)
    .slice(0, 40)
    .map((e) => ({ a: e.a, b: e.b, edges: e.edges, via: [...e.via].slice(0, 6).map((v) => ({ node_id: v, name: nameOf(v) })) }));
  const islands = comps.slice(1).filter((c) => c.length >= 2).length;
  const singletons = comps.filter((c) => c.length === 1).length;

  await query(
    `INSERT INTO mesh_resilience (computed_at, window_days, nodes, edges, components, largest, cut_nodes, critical, curves, extra)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [toMysqlUtc(new Date()), r.window_days, adj.size, edgeCount(adj), comps.length, comps[0]?.length ?? 0, cut.size,
      JSON.stringify(critical), JSON.stringify(curves), JSON.stringify({ islands, singletons, clusters, cluster_links: clusterLinks, modularity: Math.round(modularity * 1000) / 1000 })],
  );
  await query(
    `DELETE FROM mesh_resilience WHERE id NOT IN (SELECT id FROM (SELECT id FROM mesh_resilience ORDER BY id DESC LIMIT ${KEEP_SNAPSHOTS}) keep)`,
  );
  return true;
}
