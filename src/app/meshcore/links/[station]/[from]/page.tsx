import Link from "next/link";
import { notFound } from "next/navigation";
import { moduleDenied } from "../../../../../components/ModuleGate.tsx";
import { getLinkHistory, listLinks, listObservers } from "../../../../../db/mcpackets.ts";
import { fmtAge, fmtRssi, fmtSnr } from "../../../../../lib/format.ts";
import { linkPredictions } from "../../../../../db/mcpredict.ts";
import { effectiveConfig } from "../../../../../db/appsettings.ts";
import { SNR_LIMIT_DB } from "../../../../../meshcore/links.ts";
import { cn } from "../../../../../lib/cn.ts";
import { DbError } from "../../../../../components/DbError.tsx";
import { LinkQuality, LinkTrend, LinkVerdict } from "../../../../../components/LinkQuality.tsx";
import { NetworkTag } from "../../../../../components/NetworkTag.tsx";
import { TelemetryChart } from "../../../../../components/TelemetryChart.tsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "MeshCore link" };

const RANGES = [7, 30, 90];

export default async function McLinkPage({ params, searchParams }: { params: Promise<{ station: string; from: string }>; searchParams: Promise<{ days?: string }> }) {
  const denied = await moduleDenied("meshcore"); if (denied) return denied;
  const { station, from } = await params;
  const asked = Number((await searchParams).days);
  const days = RANGES.includes(asked) ? asked : 30;
  let links, stations, points, pred;
  try {
    [links, stations, points] = await Promise.all([listLinks(90), listObservers(), getLinkHistory(station, from, days)]);
    pred = await linkPredictions(links, await effectiveConfig());
  } catch (e) {
    return <DbError error={e} />;
  }
  const l = links.find((x) => x.station === station && x.from === from);
  if (!l) notFound();
  const p = pred.get(`${station} ${from}`);
  const st = stations.find((s) => s.pubkey === station);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="eyebrow"><span className="eyebrow-bar" />{st?.name ?? station.slice(0, 8)} hears {l.name ?? from.slice(0, 8)}<NetworkTag network="meshcore" /></h1>
        <Link className="btn btn-outline h-8 px-3 text-[13px]" href={`/meshcore/links?days=${days}`}>All links</Link>
      </div>
      <div className="card flex flex-wrap items-center gap-x-8 gap-y-3 text-[13px]">
        <LinkQuality quality={l.quality} />
        {([["SNR", fmtSnr(l.snr)], ["Signal", fmtRssi(Math.round(l.rssi))], ["Packets", String(l.packets)], ["Last heard", `${fmtAge(l.last)} ago`]] as const).map(([k, v]) => (
          <div key={k}><div className="stat-label">{k}</div><div className="text-[15px] font-semibold tabular-nums text-ink">{v}</div></div>
        ))}
        <div><div className="stat-label">This week vs last</div><LinkTrend trend={l.trend} db={l.trend_db} /></div>
        <span className="text-[12px] text-ink-faint">Averages over 90 days.</span>
      </div>
      <div className="card text-[13px]">
        <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />Measured against predicted</h2>
        {p ? (
          <>
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              {([["Distance", `${Math.round(p.distance_km)} km`], ["Clear path", p.line_of_sight ? "Yes" : "No, over the horizon or blocked"], ["Lost to terrain and curve", `${p.blocked_db.toFixed(0)} dB`], ["Predicted SNR", fmtSnr(p.snr)], ["Measured SNR", fmtSnr(l.snr)]] as const).map(([k, v]) => (
                <div key={k}><div className="stat-label">{k}</div><div className="text-[15px] font-semibold tabular-nums text-ink">{v}</div></div>
              ))}
              <div><div className="stat-label">Against predicted</div><LinkVerdict verdict={p.verdict} db={p.diff_db} /></div>
            </div>
            <p className="mt-3 text-[12px] text-ink-faint">The prediction guesses both ends&apos; power and antennas and ignores buildings, trees and weather. Readings top out at about 12 dB, so a stronger prediction counts as met.</p>
          </>
        ) : <p className="text-ink-mute">No prediction. It needs a shared position at both ends, at least 0.3 km and at most 300 km apart, and new links can take half an hour.</p>}
      </div>
      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="eyebrow"><span className="eyebrow-bar" />History</h2>
          <div className="flex gap-1">
            {RANGES.map((d) => <Link key={d} href={`/meshcore/links/${station}/${from}?days=${d}`} className={cn("rounded-md px-2.5 py-1 text-[12px]", d === days ? "bg-raised text-ink" : "text-ink-mute hover:bg-raised hover:text-ink")}>{d} days</Link>)}
          </div>
        </div>
        <p className="text-[12px] text-ink-faint">Higher SNR is better. At spreading factor 7 a radio stops decoding at about {SNR_LIMIT_DB} dB.</p>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="min-w-0"><div className="stat-label mb-1">SNR (dB)</div><TelemetryChart height={170} series={{ label: "SNR (dB)", color: "#3f9e63", points: points.flatMap((p) => (p.snr === null ? [] : [{ t: p.t, v: p.snr }])) }} /></div>
          <div className="min-w-0"><div className="stat-label mb-1">Packets heard</div><TelemetryChart height={170} series={{ label: "Packets heard", color: "#e0b43a", points: points.map((p) => ({ t: p.t, v: p.n })) }} /></div>
        </div>
      </div>
    </div>
  );
}
