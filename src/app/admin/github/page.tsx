import Link from "next/link";
import { cookies } from "next/headers";
import { verifySession, SESSION_COOKIE } from "../../../auth/session.ts";
import { sessionAccess } from "../../../auth/rbac.ts";
import { effectiveConfig } from "../../../db/appsettings.ts";
import { latestReferrers, latestRepoCounters, releaseDownloads, trafficDays, trafficSince } from "../../../db/ghtraffic.ts";
import { normalizeRepo, type TrafficDay } from "../../../lib/ghtraffic.ts";
import { DbError } from "../../../components/DbError.tsx";
import { fmtLocal } from "../../../lib/format.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fmt = (n: number) => n.toLocaleString("en-US");

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat mt-1">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-ink-faint">{sub}</div>}
    </div>
  );
}

// Daily clones (bars) with unique cloners (inner bars). Plain SVG, no client JS.
function DailyChart({ rows }: { rows: TrafficDay[] }) {
  const W = 720, H = 160, L = 34, R = 8, T = 8, B = 22;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.clones, r.views)));
  const bw = (W - L - R) / Math.max(1, rows.length);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, Math.round(max / 2), max];
  const every = Math.max(1, Math.ceil(rows.length / 8));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Daily clones and unique cloners">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-line" strokeWidth={1} />
          <text x={L - 4} y={y(t) + 3} textAnchor="end" fontSize={10} fill="currentColor" className="text-ink-faint">{t}</text>
        </g>
      ))}
      {rows.map((r, i) => (
        <g key={r.day}>
          <title>{`${r.day}: ${r.clones} clones (${r.clone_uniques} unique), ${r.views} views (${r.view_uniques} unique)`}</title>
          <rect x={L + i * bw + 1} y={y(r.clones)} width={Math.max(1, bw - 2)} height={H - B - y(r.clones)} fill="currentColor" className="text-accent" opacity={0.35} />
          <rect x={L + i * bw + 1} y={y(r.clone_uniques)} width={Math.max(1, bw - 2)} height={H - B - y(r.clone_uniques)} fill="currentColor" className="text-accent" />
          {i % every === 0 && <text x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="currentColor" className="text-ink-faint">{r.day.slice(5)}</text>}
        </g>
      ))}
    </svg>
  );
}

export default async function GithubStatsPage() {
  const jar = await cookies();
  const session = verifySession(jar.get(SESSION_COOKIE)?.value);
  if (!session || !(await sessionAccess(session)).admin) {
    return (
      <div className="mx-auto max-w-sm py-16 text-center">
        <p className="text-[13px] text-ink-mute">Admin access required.</p>
        <Link className="btn btn-primary mt-3 h-9 px-4 text-[13px]" href="/admin/login">Sign in</Link>
      </div>
    );
  }

  let repo: string | null = null, enabled = false, zone = "UTC";
  let days: TrafficDay[] = [];
  let since: Awaited<ReturnType<typeof trafficSince>> = { first: null, clones: 0, views: 0, updated_at: null };
  let counters: Awaited<ReturnType<typeof latestRepoCounters>> = null;
  let assets: Awaited<ReturnType<typeof releaseDownloads>> = [];
  let refs: Awaited<ReturnType<typeof latestReferrers>> = [];
  try {
    const cfg = await effectiveConfig();
    zone = cfg.server.local_timezone;
    enabled = cfg.analytics.github_traffic.enabled && !!cfg.analytics.github_traffic.token;
    repo = normalizeRepo(cfg.analytics.github_traffic.repo || cfg.server.updates.github_repo);
    if (repo) {
      [days, since, counters, assets, refs] = await Promise.all([
        trafficDays(repo, 120), trafficSince(repo), latestRepoCounters(repo), releaseDownloads(repo), latestReferrers(repo),
      ]);
    }
  } catch (e) {
    return <DbError error={e} />;
  }

  const last14 = days.slice(-14);
  const c14 = last14.reduce((a, r) => a + r.clones, 0);
  const u14 = last14.reduce((a, r) => a + r.clone_uniques, 0);
  const v14 = last14.reduce((a, r) => a + r.views, 0);
  const dl = assets.reduce((a, r) => a + r.downloads, 0);
  const dlWeek = assets.reduce((a, r) => a + r.week, 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-ink">GitHub stats{repo ? `: ${repo}` : ""}</h1>
        <p className="text-[13px] text-ink-mute">
          GitHub keeps 14 days of traffic; HopWatch keeps it from the day tracking was switched on.
          {since.updated_at && <> Last snapshot {fmtLocal(since.updated_at, zone)}.</>}{" "}
          <Link className="text-accent hover:underline" href="/admin/settings">Settings -&gt; Analytics</Link>
        </p>
      </div>

      {!enabled && (
        <div className="card text-[13px] text-ink-mute">
          Tracking is off. Turn on <span className="text-ink">GitHub repo stats</span> and save a token in{" "}
          <Link className="text-accent hover:underline" href="/admin/settings">Settings -&gt; Analytics</Link>.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Clones, last 14 days" value={fmt(c14)} sub={`${fmt(u14)} daily unique cloners, summed`} />
        <Tile label="Page views, last 14 days" value={fmt(v14)} />
        <Tile label="Release downloads" value={fmt(dl)} sub={`${fmt(dlWeek)} in the last 7 days`} />
        <Tile label="Stars" value={counters ? fmt(counters.stars) : "-"} sub={counters ? `${fmt(counters.forks)} forks, ${fmt(counters.watchers)} watchers` : undefined} />
      </div>

      <section className="card space-y-2">
        <h2 className="eyebrow"><span className="eyebrow-bar" />Clones per day</h2>
        {days.length ? <DailyChart rows={days} /> : <p className="text-[13px] text-ink-faint">No snapshots yet.</p>}
        <p className="text-[11px] text-ink-faint">
          Light bar: clones; solid bar: unique cloners (UTC days). Installs and updates clone the repo, as do mirrors and
          bots, so a clone is not a person. Since {since.first ?? "-"}: {fmt(since.clones)} clones, {fmt(since.views)} views.
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-2">
          <h2 className="eyebrow"><span className="eyebrow-bar" />Release downloads</h2>
          {assets.length ? (
            <table className="data">
              <thead><tr><th>Release</th><th>Asset</th><th className="text-right">Downloads</th><th className="text-right">7 days</th></tr></thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.asset}><td>{a.tag}</td><td className="break-all">{a.asset}</td><td className="text-right">{fmt(a.downloads)}</td><td className="text-right">{fmt(a.week)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-[13px] text-ink-faint">No release assets recorded.</p>}
          <p className="text-[11px] text-ink-faint">GitHub counts uploaded assets only, not the automatic "Source code" archives.</p>
        </section>

        <section className="card space-y-2">
          <h2 className="eyebrow"><span className="eyebrow-bar" />Referrers (last 14 days)</h2>
          {refs.length ? (
            <table className="data">
              <thead><tr><th>Site</th><th className="text-right">Views</th><th className="text-right">Unique</th></tr></thead>
              <tbody>
                {refs.map((r) => (
                  <tr key={r.referrer}><td>{r.referrer}</td><td className="text-right">{fmt(r.views)}</td><td className="text-right">{fmt(r.uniques)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-[13px] text-ink-faint">No referrers reported.</p>}
        </section>
      </div>
    </div>
  );
}
