import Link from "next/link";
import { moduleDenied } from "../../../components/ModuleGate.tsx";
import { DbError } from "../../../components/DbError.tsx";
import { reachRows, reachByGateway, nodeNames, type ReachRow } from "../../../db/msgreach.ts";
import { effectiveConfig } from "../../../db/appsettings.ts";
import { summarize, dailyReach, median, REACH_BUCKETS } from "../../../lib/msgreach.ts";
import { formatNodeId } from "../../../meshtastic/types.ts";
import { cn } from "../../../lib/cn.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Message reach" };

const WINDOWS = [1, 7, 30] as const;
const pct = (v: number | null) => (v == null ? "-" : `${Math.round(v)}%`);
const num = (v: number | null, d = 1) => (v == null ? "-" : v.toFixed(d).replace(/\.0$/, ""));

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat mt-1">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-ink-faint">{sub}</div>}
    </div>
  );
}

export default async function MessageReachPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const __denied = await moduleDenied("messages"); if (__denied) return __denied;
  const sp = await searchParams;
  const days = WINDOWS.includes(Number(sp.days) as (typeof WINDOWS)[number]) ? Number(sp.days) : 7;

  let rows: ReachRow[], gateways: Awaited<ReturnType<typeof reachByGateway>>, zone = "UTC";
  try {
    [rows, gateways] = await Promise.all([reachRows(days), reachByGateway(days, 30)]);
    zone = (await effectiveConfig()).server.local_timezone;
  } catch (e) {
    return <DbError error={e} />;
  }

  const s = summarize(rows.map((r) => r.gateways));
  const daily = dailyReach(rows, zone);
  const dailyMax = Math.max(1, ...daily.map((d) => d.median ?? 0));
  const bucketMax = Math.max(1, ...s.buckets);

  // Per sender: messages, median reach, share nobody else heard. Top 30 by messages.
  const bySender = new Map<number, number[]>();
  for (const r of rows) {
    const list = bySender.get(r.from_node_id) ?? [];
    list.push(r.gateways);
    bySender.set(r.from_node_id, list);
  }
  const senders = [...bySender.entries()]
    .map(([id, g]) => ({ id, messages: g.length, median: median(g), unheard: (g.filter((x) => x === 0).length / g.length) * 100 }))
    .sort((a, b) => b.messages - a.messages)
    .slice(0, 30);
  const names = await nodeNames(senders.map((x) => x.id)).catch(() => new Map<number, string>());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="eyebrow"><span className="eyebrow-bar" />Message reach</h1>
          <p className="mt-1 max-w-3xl text-[13px] text-ink-faint">
            How far text broadcasts actually get: for every channel message, how many RF gateways heard it once its
            receptions settled (about an hour). A message only its own node uplinked counts as 0. MQTT copies do not count,
            only on-air receptions. <Link className="text-accent-strong" href="/messages">Back to messages</Link>
          </p>
        </div>
        <div className="flex gap-1">
          {WINDOWS.map((w) => (
            <Link key={w} href={`/messages/reach?days=${w}`} className={cn("btn btn-outline px-3 py-1 text-[12px]", w === days && "border-accent text-ink")}>
              {w === 1 ? "24h" : `${w}d`}
            </Link>
          ))}
        </div>
      </div>

      {s.messages === 0 ? (
        <div className="card text-[13px] text-ink-faint">
          No measured messages in this window yet. The worker measures each message about an hour after it is sent and
          backfills the last 7 days on first run.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Messages measured" value={s.messages.toLocaleString()} />
            <Tile label="Median reach" value={`${num(s.median)} gw`} sub={`mean ${num(s.mean)}`} />
            <Tile label="Heard by 2+ gateways" value={pct(s.multiPct)} sub="got beyond the sender's own patch" />
            <Tile label="Heard by no gateway" value={pct(s.unheardPct)} sub="only the sender's own uplink" />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />Distribution</h2>
              <div className="space-y-1.5">
                {REACH_BUCKETS.map((b, i) => (
                  <div key={b.label} className="flex items-center gap-2 text-[12px]">
                    <span className="w-12 flex-none text-right tabular-nums text-ink-mute">{b.label} gw</span>
                    <div className="h-3 flex-1 rounded bg-raised">
                      <div className={cn("h-3 rounded", i === 0 ? "bg-accent" : "bg-ok")} style={{ width: `${((s.buckets[i] ?? 0) / bucketMax) * 100}%` }} />
                    </div>
                    <span className="w-14 flex-none text-right tabular-nums text-ink-faint">{(s.buckets[i] ?? 0).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="card">
              <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />Median reach by day ({zone})</h2>
              <div className="flex h-36 items-end gap-1">
                {daily.map((d) => (
                  <div key={d.day} className="flex h-full flex-1 flex-col justify-end" title={`${d.day}: median ${num(d.median)} gw over ${d.messages} message(s)`}>
                    <div className="rounded-t bg-ok/80" style={{ height: `${((d.median ?? 0) / dailyMax) * 100}%`, minHeight: 2 }} />
                  </div>
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-ink-faint">
                <span>{daily[0]?.day}</span><span>{daily[daily.length - 1]?.day}</span>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card overflow-x-auto">
              <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />By sender</h2>
              <table className="data">
                <thead><tr><th>Node</th><th className="text-right">Messages</th><th className="text-right">Median reach</th><th className="text-right">Unheard</th></tr></thead>
                <tbody>
                  {senders.map((x) => (
                    <tr key={x.id}>
                      <td><Link className="callsign" href={`/nodes/${x.id}`}>{names.get(x.id) ?? formatNodeId(x.id)}</Link></td>
                      <td className="text-right tabular-nums">{x.messages}</td>
                      <td className="text-right tabular-nums">{num(x.median)}</td>
                      <td className={cn("text-right tabular-nums", x.unheard >= 50 ? "text-accent-strong" : "text-ink-mute")}>{pct(x.unheard)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card overflow-x-auto">
              <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />By gateway</h2>
              <p className="mb-2 text-[12px] text-ink-faint">Share of the {s.messages.toLocaleString()} measured messages each gateway heard, and how many of those it heard direct.</p>
              <table className="data">
                <thead><tr><th>Gateway</th><th className="text-right">Heard</th><th className="text-right">Share</th><th className="text-right">Direct</th></tr></thead>
                <tbody>
                  {gateways.map((g) => (
                    <tr key={g.gateway_id}>
                      <td><Link className="callsign" href={`/gateways/${g.gateway_id}`}>{g.name ?? formatNodeId(g.gateway_id)}</Link></td>
                      <td className="text-right tabular-nums">{g.heard.toLocaleString()}</td>
                      <td className="text-right tabular-nums">{pct((g.heard / s.messages) * 100)}</td>
                      <td className="text-right tabular-nums text-ink-mute">{g.direct.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
