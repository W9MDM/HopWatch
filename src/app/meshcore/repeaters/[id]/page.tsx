import Link from "next/link";
import { notFound } from "next/navigation";
import { moduleDenied } from "../../../../components/ModuleGate.tsx";
import { pageAccess } from "../../../../auth/rbac.ts";
import { effectiveConfig } from "../../../../db/appsettings.ts";
import { getRepeaterEvents, getRepeaterNeighbors, getRepeaterOverview, getRepeaterSamples, publicEvent, type SamplePoint } from "../../../../db/mcrepeater.ts";
import { convertTemp, fmtAge, fmtLocal, fmtRssi, fmtSnr, tempUnitLabel } from "../../../../lib/format.ts";
import { cn } from "../../../../lib/cn.ts";
import { AutoRefresh } from "../../../../components/AutoRefresh.tsx";
import { DbError } from "../../../../components/DbError.tsx";
import { NetworkTag } from "../../../../components/NetworkTag.tsx";
import { TelemetryChart, type Series } from "../../../../components/TelemetryChart.tsx";
import { RepeaterState, fmtPct, fmtUptime } from "../../../../components/RepeaterState.tsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "MeshCore repeater" };

const RANGES = [{ h: 24, label: "24 hours" }, { h: 168, label: "7 days" }, { h: 720, label: "30 days" }];
const EVENT: Record<string, { label: string; tone: string }> = {
  down: { label: "Stopped answering", tone: "text-accent-strong" }, up: { label: "Back", tone: "text-ok" },
  reboot: { label: "Rebooted", tone: "text-gold-ink" }, restart: { label: "OpenHop restarted", tone: "text-gold-ink" },
  auth: { label: "Token refused", tone: "text-gold-ink" },
};

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <div className="stat-label">{label}</div>
      <div className="text-lg font-semibold tabular-nums text-ink">{value}</div>
      {sub && <div className="text-[11px] text-ink-faint">{sub}</div>}
    </div>
  );
}

const series = (label: string, color: string, rows: SamplePoint[], pick: (r: SamplePoint) => number | null): Series => ({
  label, color,
  points: rows.flatMap((r) => { const v = pick(r); return v === null ? [] : [{ t: r.t, v: Number(v) }]; }),
});

export default async function RepeaterPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ hours?: string }> }) {
  const denied = await moduleDenied("meshcore"); if (denied) return denied;
  const { id } = await params;
  const asked = Number((await searchParams).hours);
  const hours = RANGES.some((r) => r.h === asked) ? asked : 24;

  let r, samples, neighbors, events, cfg, admin = false;
  try {
    cfg = await effectiveConfig();
    [[r], admin] = await Promise.all([getRepeaterOverview(id), pageAccess().then((a) => a.admin)]);
    if (r) [samples, neighbors, events] = await Promise.all([getRepeaterSamples(id, hours), getRepeaterNeighbors(id), getRepeaterEvents(id)]);
  } catch (e) {
    return <DbError error={e} />;
  }
  if (!r || !samples || !neighbors || !events || !cfg.meshcore.enabled || (!r.enabled && !admin)) notFound();

  const s = r.snapshot;
  const zone = cfg.server.local_timezone;
  const unit = cfg.server.ui.temperature_unit;
  const up = r.state === "up";
  const charts: Series[] = [
    series("Noise floor (dBm)", "#e0b43a", samples, (x) => x.noise),
    series("Packets heard per hour", "#3f9e63", samples, (x) => x.packets),
    series("Time sending (%)", "#f04747", samples, (x) => x.tx),
    series("Time receiving (%)", "#5bb37e", samples, (x) => x.rx),
    series(`Computer temperature (${tempUnitLabel(unit)})`, "#a4a39c", samples, (x) => (x.temp === null ? null : convertTemp(Number(x.temp), unit))),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="eyebrow"><span className="eyebrow-bar" />{r.name}<NetworkTag network="meshcore" /></h1>
        <div className="flex items-center gap-2">
          <Link className="btn btn-outline h-8 px-3 text-[13px]" href="/meshcore/repeaters">All repeaters</Link>
          <AutoRefresh intervalMs={30000} />
        </div>
      </div>

      <div className="card space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <RepeaterState state={r.state} />
          <span className="text-[13px] text-ink-mute">
            {r.last_ok_at ? `Last answered ${fmtAge(r.last_ok_at)} ago.` : "It has not answered yet."}
            {!up && s ? " These are the last values it reported." : ""}
          </span>
        </div>
        {admin && r.last_error && <p className="text-[13px] text-accent-strong">Last check: {r.last_error}.</p>}
        {s && (
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
            <Fact label="Uptime" value={up ? fmtUptime(s.system_uptime_s ?? s.service_uptime_s) : "-"} sub={up && s.system_uptime_s !== null ? `OpenHop ${fmtUptime(s.service_uptime_s)}` : undefined} />
            <Fact label="Noise floor" value={s.noise_floor_dbm === null ? "-" : `${s.noise_floor_dbm.toFixed(0)} dBm`} sub="lower is better" />
            <Fact label="Heard" value={r.hour.rx === null ? "-" : String(r.hour.rx)} sub="packets, last hour" />
            <Fact label="Repeated" value={r.hour.forwarded === null ? "-" : String(r.hour.forwarded)} sub="packets, last hour" />
            <Fact label="Time sending" value={fmtPct(r.hour.tx_air_pct)} sub="last hour" />
            <Fact label="Neighbors" value={String(neighbors.length)} sub={`of ${s.heard_total} nodes heard`} />
          </div>
        )}
      </div>

      {admin && s && (
        <div className="card">
          <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />Setup (admins only)</h2>
          <div className="grid grid-cols-1 gap-x-8 gap-y-1 text-[13px] sm:grid-cols-2 lg:grid-cols-3">
            {([
              ["Name on the mesh", s.node_name],
              ["Radio", s.frequency_hz ? `${(s.frequency_hz / 1e6).toFixed(3)} MHz, ${(s.bandwidth_hz ?? 0) / 1000} kHz, SF${s.spreading_factor ?? "?"}, CR${s.coding_rate ?? "?"}` : null],
              ["Transmit setting", s.tx_power_dbm === null ? null : `${s.tx_power_dbm} dBm at the radio chip`],
              ["Path hash", s.path_hash_bytes ? `${s.path_hash_bytes}-byte` : null],
              ["Mode", s.mode], ["Radio status", s.radio_status], ["OpenHop version", s.version],
              ["Memory / disk used", s.mem_pct === null ? null : `${s.mem_pct.toFixed(0)}% / ${s.disk_pct?.toFixed(0) ?? "-"}%`],
              ["Address", r.base_url],
            ] as [string, string | null][]).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b border-line/60 py-1"><span className="text-ink-faint">{k}</span><span className="text-right text-ink">{v ?? "-"}</span></div>
            ))}
          </div>
          {s.pubkey && <p className="mt-3 break-all text-[12px] text-ink-faint">Public key <span className="mono text-ink-mute">{s.pubkey}</span></p>}
        </div>
      )}

      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="eyebrow"><span className="eyebrow-bar" />History</h2>
          <div className="flex gap-1">
            {RANGES.map((x) => (
              <Link key={x.h} href={`/meshcore/repeaters/${r.id}?hours=${x.h}`} className={cn("rounded-md px-2.5 py-1 text-[12px]", x.h === hours ? "bg-raised text-ink" : "text-ink-mute hover:bg-raised hover:text-ink")}>{x.label}</Link>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {charts.map((c) => (
            <div key={c.label} className="min-w-0"><div className="stat-label mb-1">{c.label}</div><TelemetryChart series={c} height={150} /></div>
          ))}
        </div>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="eyebrow mb-1"><span className="eyebrow-bar" />Neighbors</h2>
        <p className="mb-3 text-[12px] text-ink-faint">Nodes this repeater hears directly, with no relay in between.</p>
        <table className="data">
          <thead><tr><th>Name</th><th>Type</th><th>Signal</th><th>SNR</th><th>Adverts</th><th>Last heard</th></tr></thead>
          <tbody>
            {neighbors.length === 0 && <tr><td colSpan={6} className="text-ink-faint">None yet.</td></tr>}
            {neighbors.map((n) => (
              <tr key={n.pubkey}>
                <td title={n.pubkey}>{n.name ?? <span className="mono">{n.pubkey.slice(0, 8)}</span>}</td>
                <td className="text-ink-mute">{(n.kind ?? "-").toLowerCase().replace(/_/g, " ")}</td>
                <td className="tabular-nums">{fmtRssi(n.rssi)}</td>
                <td className="tabular-nums">{fmtSnr(n.snr)}</td>
                <td className="tabular-nums">{n.advert_count ?? "-"}</td>
                <td className="text-ink-mute">{n.last_seen ? `${fmtAge(n.last_seen)} ago` : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />Events</h2>
        <table className="data">
          <thead><tr><th>When</th><th>What</th><th>Detail</th></tr></thead>
          <tbody>
            {events.length === 0 && <tr><td colSpan={3} className="text-ink-faint">Nothing has gone wrong since it was attached.</td></tr>}
            {events.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap text-ink-mute">{fmtLocal(e.at, zone)}</td>
                <td className={cn("whitespace-nowrap", EVENT[e.kind]?.tone)}>{EVENT[e.kind]?.label ?? e.kind}</td>
                <td className="text-ink-mute">{admin ? e.detail : publicEvent(e).detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
