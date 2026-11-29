import { query, clampLimit } from "./client.ts";
import { toMysqlUtc } from "../lib/time.ts";

// Read side of message reachability (/messages/reach). Written by src/worker/msgreach.ts.

export interface ReachRow { observed_at: string; from_node_id: number; gateways: number; direct: number }

export async function reachRows(days: number): Promise<ReachRow[]> {
  const d = clampLimit(days, 90, 7);
  const since = toMysqlUtc(new Date(Date.now() - d * 86_400_000));
  const rows = await query<ReachRow>(
    `SELECT observed_at, from_node_id, gateways, direct FROM message_reach WHERE observed_at >= ? ORDER BY observed_at LIMIT 50000`,
    [since],
  );
  return rows.map((r) => ({ ...r, from_node_id: Number(r.from_node_id), gateways: Number(r.gateways), direct: Number(r.direct) }));
}

/** Share of the window's measured messages each gateway heard (top N by messages heard). */
export async function reachByGateway(days: number, limit = 30): Promise<{ gateway_id: number; name: string | null; heard: number; direct: number }[]> {
  const d = clampLimit(days, 90, 7);
  const since = toMysqlUtc(new Date(Date.now() - d * 86_400_000));
  const rows = await query<{ gateway_id: number; name: string | null; heard: number; direct: number }>(
    `SELECT mg.gateway_id, n.long_name AS name, COUNT(*) AS heard, SUM(mg.direct) AS direct
     FROM message_reach_gateway mg
     LEFT JOIN gateways g ON g.gateway_id = mg.gateway_id
     LEFT JOIN nodes n ON n.node_id = COALESCE(g.owner_node_id, mg.gateway_id)
     WHERE mg.observed_at >= ?
     GROUP BY mg.gateway_id, n.long_name
     ORDER BY heard DESC LIMIT ${clampLimit(limit, 200, 30)}`,
    [since],
  );
  return rows.map((r) => ({ ...r, gateway_id: Number(r.gateway_id), heard: Number(r.heard), direct: Number(r.direct) }));
}

export async function nodeNames(ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const uniq = [...new Set(ids)].slice(0, 2000);
  if (!uniq.length) return out;
  const rows = await query<{ node_id: number; long_name: string | null; short_name: string | null }>(
    `SELECT node_id, long_name, short_name FROM nodes WHERE node_id IN (${uniq.map(() => "?").join(",")})`,
    uniq,
  );
  for (const r of rows) {
    const name = r.long_name || r.short_name;
    if (name) out.set(Number(r.node_id), name);
  }
  return out;
}
