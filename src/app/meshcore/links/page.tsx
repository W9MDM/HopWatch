import Link from "next/link";
import { moduleDenied } from "../../../components/ModuleGate.tsx";
import { listLinks, listObservers } from "../../../db/mcpackets.ts";
import { linkPredictions } from "../../../db/mcpredict.ts";
import { effectiveConfig } from "../../../db/appsettings.ts";
import { predictSettings } from "../../../meshcore/predict.ts";
import { fmtAge, fmtRssi, fmtSnr } from "../../../lib/format.ts";
import { cn } from "../../../lib/cn.ts";
import { DbError } from "../../../components/DbError.tsx";
import { splitShort } from "../../../meshcore/links.ts";
import { LinkQuality, LinkTrend, LinkVerdict } from "../../../components/LinkQuality.tsx";
import { NetworkTag } from "../../../components/NetworkTag.tsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "MeshCore links" };

const RANGES = [7, 30, 90];

export default async function McLinksPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const denied = await moduleDenied("meshcore"); if (denied) return denied;
  const asked = Number((await searchParams).days);
  const days = RANGES.includes(asked) ? asked : 30;
  let links, stations, pred, ps;
  try {
    const cfg = await effectiveConfig();
    [links, stations] = await Promise.all([listLinks(days), listObservers()]);
    pred = await linkPredictions(links, cfg);
    ps = predictSettings(cfg.meshcore.predict);
  } catch (e) {
    return <DbError error={e} />;
  }
  const groups = stations.map((s) => ({ s, ...splitShort(links.filter((l) => l.station === s.pubkey)) })).filter((g) => g.main.length + g.short.length > 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="eyebrow"><span className="eyebrow-bar" />Links<NetworkTag network="meshcore" /></h1>
        <div className="flex gap-1">
          {RANGES.map((d) => <Link key={d} href={`/meshcore/links?days=${d}`} className={cn("rounded-md px-2.5 py-1 text-[12px]", d === days ? "bg-raised text-ink" : "text-ink-mute hover:bg-raised hover:text-ink")}>{d} days</Link>)}
        </div>
      </div>
      <p className="text-[13px] text-ink-faint">
        The radios each station hears directly, and how well. A relayed packet counts for the last relay, because that is the
        radio that was heard. Packets too weak to decode are never seen, so a poor link&apos;s average looks better than it is.
      </p>
      <p className="text-[13px] text-ink-faint">
        Predicted SNR comes from the terrain and the Earth&apos;s curve between the two, assuming {ps.tx_power_dbm} dBm, {ps.antenna_gain_dbi} dBi
        antennas {ps.antenna_height_m} m up at both ends. The real power and antennas are not known, so only gaps over 10 dB are called out.
        &quot;Better&quot; on a long path usually means unusual radio conditions, not a link to count on.
      </p>
      {groups.length === 0 && <div className="card text-[13px] text-ink-mute">No links in the last {days} days.</div>}
      {groups.map(({ s, main, short }) => (
        <div key={s.pubkey} className="card overflow-x-auto">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="eyebrow"><span className="eyebrow-bar" />{s.name ?? s.pubkey.slice(0, 8)}</h2>
            <span className="text-[12px] text-ink-faint">last packet {fmtAge(s.last_heard_at)} ago</span>
          </div>
          <table className="data">
            <thead><tr><th>Hears</th><th>Quality</th><th>SNR</th><th>Signal</th><th>Packets</th><th>Distance</th><th>Predicted SNR</th><th>Vs predicted</th><th>This week vs last</th><th>Last heard</th></tr></thead>
            <tbody>
              {main.map((l) => { const p = pred.get(`${l.station} ${l.from}`); return (
                <tr key={l.from}>
                  <td><Link className="text-accent-strong" href={`/meshcore/links/${l.station}/${l.from}?days=${days}`}>{l.name ?? <span className="mono">{l.from.slice(0, 8)}</span>}</Link>
                    {!l.known && <div className="text-[11px] text-ink-faint">relay not identified</div>}</td>
                  <td><LinkQuality quality={l.quality} /></td>
                  <td className="tabular-nums">{fmtSnr(l.snr)}</td><td className="tabular-nums">{fmtRssi(Math.round(l.rssi))}</td>
                  <td className="tabular-nums">{l.packets}</td><td className="whitespace-nowrap tabular-nums">{p ? `${Math.round(p.distance_km)} km` : "-"}</td><td className="tabular-nums">{p ? fmtSnr(p.snr) : "-"}</td><td className="whitespace-nowrap"><LinkVerdict verdict={p?.verdict} db={p?.diff_db} /></td>
                  <td><LinkTrend trend={l.trend} db={l.trend_db} /></td>
                  <td className="whitespace-nowrap text-ink-mute">{fmtAge(l.last)} ago</td>
                </tr>
              ); })}
            </tbody>
          </table>
          {short.length > 0 && (
            <p className="mt-3 text-[12px] text-ink-faint">
              Also heard with one-byte IDs, which many relays share, so not counted above:{" "}
              {short.map(({ link: l, likely }, i) => (
                <span key={l.from}>{i > 0 && ", "}<Link className="hover:text-ink" href={`/meshcore/links/${l.station}/${l.from}?days=${days}`}><span className="mono">{l.from}</span> ({l.packets} packets{likely ? `, probably ${likely}` : ""})</Link></span>
              ))}.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
