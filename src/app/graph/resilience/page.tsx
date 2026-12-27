import Link from "next/link";
import { moduleDenied } from "../../../components/ModuleGate.tsx";
import { DbError } from "../../../components/DbError.tsx";
import { latestResilience, resilienceHistory, positionsFor, namesFor, type ResilienceSnapshot } from "../../../db/resilience.ts";
import { mapTiles } from "../../../lib/maptiles.ts";
import { ClusterMap, type ClusterPoint, type ClusterLegend } from "../../../components/ClusterMap.tsx";
import { clusterColor } from "../../../lib/clustercolors.ts";
import { effectiveConfig } from "../../../db/appsettings.ts";
import { pageAccess } from "../../../auth/rbac.ts";
import { fuzzDecimalsFor, fuzzLatLon } from "../../../lib/fuzz.ts";
import { fmtLocal } from "../../../lib/format.ts";
import { formatNodeId } from "../../../meshtastic/types.ts";
import { cn } from "../../../lib/cn.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Mesh resilience" };

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className={cn("stat mt-1", tone)}>{value}</div>
      {sub && <div className="mt-1 text-[11px] text-ink-faint">{sub}</div>}
    </div>
  );
}

// Largest-component share vs share of nodes removed, targeted (red) vs random (green).
function FailureChart({ snap }: { snap: ResilienceSnapshot }) {
  const W = 560, H = 220, L = 36, B = 26, T = 8, R = 8;
  const { targeted, random, removed_max } = snap.curves;
  if (!targeted.length || snap.nodes === 0) return <p className="text-[13px] text-ink-faint">Not enough links to simulate yet.</p>;
  const maxPct = (removed_max / snap.nodes) * 100;
  const x = (i: number, len: number) => L + (len > 1 ? (i / (len - 1)) : 0) * (W - L - R);
  const y = (v: number) => T + (1 - v) * (H - T - B);
  const line = (c: number[]) => c.map((v, i) => `${x(i, c.length).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Failure simulation: largest connected share vs nodes removed">
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-line" strokeWidth={1} />
          <text x={L - 6} y={y(t) + 4} textAnchor="end" className="fill-ink-faint" fontSize={10}>{Math.round(t * 100)}%</text>
        </g>
      ))}
      <text x={L} y={H - 6} className="fill-ink-faint" fontSize={10}>0%</text>
      <text x={W - R} y={H - 6} textAnchor="end" className="fill-ink-faint" fontSize={10}>{maxPct.toFixed(0)}% of nodes removed ({removed_max})</text>
      <polyline points={line(random)} fill="none" stroke="#3f9e63" strokeWidth={2} />
      <polyline points={line(targeted)} fill="none" stroke="#f04747" strokeWidth={2} />
    </svg>
  );
}

export default async function ResiliencePage() {
  const __denied = await moduleDenied("graph"); if (__denied) return __denied;
  let snap: ResilienceSnapshot | null, history: Awaited<ReturnType<typeof resilienceHistory>>, zone = "UTC";
  try {
    [snap, history] = await Promise.all([latestResilience(), resilienceHistory(96)]);
    zone = (await effectiveConfig()).server.local_timezone;
  } catch (e) {
    return <DbError error={e} />;
  }

  const header = (
    <div>
      <h1 className="eyebrow"><span className="eyebrow-bar" />Mesh resilience</h1>
      <p className="mt-1 max-w-3xl text-[13px] text-ink-faint">
        Which nodes hold the RF mesh together. The graph is every zero-hop RF link seen recently: a gateway hearing a node
        direct, or a node reporting a neighbor (NeighborInfo). Relayed receptions and MQTT do not count, since they are not
        RF paths. A <b className="text-ink">cut node</b> is one whose loss splits the mesh; <b className="text-ink">stranded</b> is how many
        nodes would lose their only RF path to the rest. <Link className="text-accent-strong" href="/graph">Open the graph</Link>
      </p>
    </div>
  );
  if (!snap) {
    return (
      <div className="space-y-4">
        {header}
        <div className="card text-[13px] text-ink-faint">No snapshot yet. The worker computes one at startup and every 30 minutes (Admin, Settings, Analytics: Compute mesh resilience).</div>
      </div>
    );
  }

  // Sub-mesh clusters: positioned members for the map, labels for the legend.
  const clusters = snap.extra?.clusters ?? [];
  const clusterLinks = snap.extra?.cluster_links ?? [];
  const idx = new Map(clusters.map((c, i) => [c.id, i]));
  const legend: ClusterLegend[] = clusters.map((c, i) => ({ cluster: i, label: c.label ?? formatNodeId(c.label_node), size: c.size }));
  let points: ClusterPoint[] = [];
  let tile: Awaited<ReturnType<typeof mapTiles>> | null = null;
  if (clusters.length) {
    try {
      const allIds = clusters.flatMap((c) => c.members);
      const [pos, names, t] = await Promise.all([positionsFor(allIds), namesFor(allIds), mapTiles()]);
      tile = t;
      points = clusters.flatMap((c, i) => c.members.flatMap((id) => {
        const p = pos.get(id);
        return p ? [{ node_id: id, lat: p.lat, lon: p.lon, cluster: i, name: names.get(id) ?? null }] : [];
      }));
      // Public fuzz grid for non-admins, as on /map (suppressed nodes are excluded in positionsFor).
      const dec = fuzzDecimalsFor(await effectiveConfig(), (await pageAccess()).admin);
      if (dec != null) points = fuzzLatLon(points, dec) as ClusterPoint[];
    } catch { /* the cluster map is optional; tables below still render */ }
  }
  const clusterName = (id: number) => { const i = idx.get(id); return i == null ? `#${id}` : legend[i]!.label; };

  const largestPct = snap.nodes ? (snap.largest / snap.nodes) * 100 : 0;
  const t10 = (() => {
    const i = Math.round(snap.curves.targeted.length * 0.5);
    return snap.curves.targeted[i] ?? null;
  })();
  const cutTrend = history.map((h) => h.cut_nodes);
  const trendMax = Math.max(1, ...cutTrend);

  return (
    <div className="space-y-4">
      {header}
      <p className="text-[11px] text-ink-faint">
        Snapshot {fmtLocal(snap.computed_at, zone)} over the last {snap.window_days} day{snap.window_days === 1 ? "" : "s"} of links.
      </p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Nodes with RF links" value={snap.nodes.toLocaleString()} sub={`${snap.edges.toLocaleString()} links`} />
        <Tile label="Main mesh" value={`${largestPct.toFixed(0)}%`} sub={`${snap.largest.toLocaleString()} nodes in the largest connected piece`} />
        <Tile label="Separate pieces" value={snap.components.toLocaleString()} sub={`${snap.extra?.islands ?? 0} islands of 2+, ${snap.extra?.singletons ?? 0} lone nodes`} />
        <Tile label="Cut nodes" value={snap.cut_nodes.toLocaleString()} sub="single points of failure" tone={snap.cut_nodes > 0 ? "text-gold-ink" : "text-ok"} />
        <Tile label="After losing top relays" value={t10 != null ? `${Math.round(t10 * 100)}%` : "-"} sub={`main mesh share after removing the top ${Math.round(snap.curves.removed_max * 0.5)} by path share`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <h2 className="eyebrow mb-1"><span className="eyebrow-bar" />Failure simulation</h2>
          <p className="mb-2 text-[12px] text-ink-faint">
            Share of nodes still in the largest connected piece as nodes drop out. <span style={{ color: "#f04747" }}>Red</span>: the busiest
            relays fail first (worst case). <span style={{ color: "#3f9e63" }}>Green</span>: random nodes fail (average of 10 runs). A wide gap means
            the mesh leans on a few relays.
          </p>
          <FailureChart snap={snap} />
        </div>
        <div className="card">
          <h2 className="eyebrow mb-1"><span className="eyebrow-bar" />Cut nodes over time</h2>
          <p className="mb-2 text-[12px] text-ink-faint">Single points of failure per snapshot (last {history.length}).</p>
          <div className="flex h-40 items-end gap-px">
            {history.map((h) => (
              <div key={h.computed_at} className="flex h-full max-w-3 flex-1 flex-col justify-end" title={`${fmtLocal(h.computed_at, zone)}: ${h.cut_nodes} cut nodes, ${h.nodes} nodes`}>
                <div className="rounded-t bg-gold/70" style={{ height: `${(h.cut_nodes / trendMax) * 100}%`, minHeight: 1 }} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="eyebrow mb-1"><span className="eyebrow-bar" />Critical relays</h2>
        <p className="mb-2 text-[12px] text-ink-faint">
          Ranked by how many nodes each would strand, then by its share of all shortest RF paths. These are the sites worth a
          backup: a second repeater in range, a better battery, or a solar upgrade.
        </p>
        {snap.critical.length === 0 ? (
          <p className="text-[13px] text-ink-faint">No critical relays: every node has more than one RF path.</p>
        ) : (
          <table className="data">
            <thead>
              <tr><th className="text-right">#</th><th>Node</th><th>Role</th><th className="text-right">Stranded if lost</th><th className="text-right">Path share</th><th className="text-right">RF links</th></tr>
            </thead>
            <tbody>
              {snap.critical.map((c, i) => (
                <tr key={c.node_id}>
                  <td className="text-right tabular-nums text-ink-faint">{i + 1}</td>
                  <td><Link className="callsign" href={`/nodes/${c.node_id}`}>{c.name ?? formatNodeId(c.node_id)}</Link></td>
                  <td className="text-ink-mute">{c.role ?? "-"}</td>
                  <td className={cn("text-right tabular-nums", c.stranded >= 5 ? "text-accent-strong" : c.stranded > 0 ? "text-gold-ink" : "text-ink-faint")}>{c.stranded || "-"}</td>
                  <td className="text-right tabular-nums">{(c.betweenness * 100).toFixed(1)}%</td>
                  <td className="text-right tabular-nums text-ink-mute">{c.degree}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {clusters.length > 0 && (
        <div className="card space-y-3">
          <div>
            <h2 className="eyebrow mb-1"><span className="eyebrow-bar" />Sub-meshes</h2>
            <p className="text-[12px] text-ink-faint">
              Natural clusters in the RF link graph (Louvain community detection{snap.extra?.modularity != null ? `, modularity ${snap.extra.modularity.toFixed(2)}` : ""}):
              groups of nodes that hear each other far more than they hear anyone else. Clusters of {3}+ nodes are shown; labels are each
              cluster{"'"}s busiest relay. Where two clusters touch through only one or two links, that crossing is worth reinforcing.
              Only nodes with a real GPS position appear on the map.
            </p>
          </div>
          {tile && <ClusterMap points={points} legend={legend} tile={tile} />}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="overflow-x-auto">
              <table className="data">
                <thead><tr><th>Sub-mesh</th><th className="text-right">Nodes</th><th className="text-right">Links out</th></tr></thead>
                <tbody>
                  {clusters.map((c, i) => (
                    <tr key={c.id}>
                      <td>
                        <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: clusterColor(i) }} />
                        <Link className="callsign" href={`/nodes/${c.label_node}`}>{legend[i]!.label}</Link>
                      </td>
                      <td className="text-right tabular-nums">{c.size}</td>
                      <td className={cn("text-right tabular-nums", c.bridges <= 1 ? "text-accent-strong" : c.bridges <= 3 ? "text-gold-ink" : "text-ink-mute")}>{c.bridges}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto">
              <table className="data">
                <thead><tr><th>Where sub-meshes touch</th><th className="text-right">RF links</th><th>Through</th></tr></thead>
                <tbody>
                  {clusterLinks.length === 0 && <tr><td colSpan={3} className="text-ink-faint">No links between the shown clusters.</td></tr>}
                  {clusterLinks.map((l) => (
                    <tr key={`${l.a}:${l.b}`}>
                      <td className="text-ink">{clusterName(l.a)} <span className="text-ink-faint">and</span> {clusterName(l.b)}</td>
                      <td className={cn("text-right tabular-nums", l.edges <= 1 ? "text-accent-strong" : l.edges <= 2 ? "text-gold-ink" : "text-ink-mute")}>{l.edges}</td>
                      <td className="text-[12px] text-ink-mute">
                        {l.via.map((v, j) => (
                          <span key={v.node_id}>{j > 0 && ", "}<Link className="callsign" href={`/nodes/${v.node_id}`}>{v.name ?? formatNodeId(v.node_id)}</Link></span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <p className="text-[11px] text-ink-faint">
        Limits: a link only counts once HopWatch has evidence of it (a gateway heard it direct, or NeighborInfo reported it). A real
        RF path HopWatch never observed is missing from the graph, so a cut node may have a backup path we cannot see: treat stranded
        counts as the worst case, and a cut node as a site worth checking rather than a proven single point of failure.
      </p>
    </div>
  );
}
