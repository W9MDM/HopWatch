import Link from "next/link";
import { moduleDenied } from "../../../components/ModuleGate.tsx";
import { pageAccess } from "../../../auth/rbac.ts";
import { effectiveConfig } from "../../../db/appsettings.ts";
import { getRepeaterOverview } from "../../../db/mcrepeater.ts";
import { fmtAge } from "../../../lib/format.ts";
import { AutoRefresh } from "../../../components/AutoRefresh.tsx";
import { DbError } from "../../../components/DbError.tsx";
import { NetworkTag } from "../../../components/NetworkTag.tsx";
import { RepeaterState, fmtPct, fmtUptime } from "../../../components/RepeaterState.tsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "MeshCore repeaters" };

function Fact({ label, value, title }: { label: string; value: string; title?: string }) {
  return <div title={title}><div className="stat-label">{label}</div><div className="text-[15px] font-semibold tabular-nums text-ink">{value}</div></div>;
}

export default async function RepeatersPage() {
  const denied = await moduleDenied("meshcore"); if (denied) return denied;
  let rows, admin = false, on = false;
  try {
    [rows, admin, on] = await Promise.all([getRepeaterOverview(), pageAccess().then((a) => a.admin), effectiveConfig().then((c) => c.meshcore.enabled)]);
  } catch (e) {
    return <DbError error={e} />;
  }
  const shown = on ? rows.filter((r) => r.enabled) : [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="eyebrow"><span className="eyebrow-bar" />Repeaters<NetworkTag network="meshcore" /></h1>
        {shown.length > 0 && <AutoRefresh intervalMs={30000} />}
      </div>
      <p className="text-[13px] text-ink-faint">
        How the MeshCore repeaters attached to this HopWatch are doing, as reported by the repeaters themselves.
      </p>

      {shown.length === 0 && (
        <div className="card text-[13px] text-ink-mute">
          {!on ? "MeshCore is turned off." : "No repeaters are attached yet."}{" "}
          {admin && <Link className="text-accent-strong" href="/admin/settings?tab=mc-repeaters">Set it up in Settings</Link>}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {shown.map((r) => {
          const s = r.snapshot;
          const stale = r.state !== "up";
          return (
            <Link key={r.id} href={`/meshcore/repeaters/${r.id}`} className="card block space-y-4 transition-colors hover:border-line-strong">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold text-ink">{r.name}</div>
                  {s?.node_name && s.node_name !== r.name && <div className="truncate text-[12px] text-ink-faint">{s.node_name}</div>}
                </div>
                <RepeaterState state={r.state} />
              </div>
              {s ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                  <Fact label="Uptime" value={stale ? "-" : fmtUptime(s.system_uptime_s ?? s.service_uptime_s)} title="Since the computer it runs on last booted" />
                  <Fact label="Noise floor" value={s.noise_floor_dbm === null ? "-" : `${s.noise_floor_dbm.toFixed(0)} dBm`} title="Background radio noise. Lower (more negative) is better" />
                  <Fact label="Neighbors" value={String(r.neighbor_count)} title="Nodes it hears with no relay in between" />
                  <Fact label="Heard, last hour" value={r.hour.rx === null ? "-" : `${r.hour.rx} packets`} />
                  <Fact label="Repeated, last hour" value={r.hour.forwarded === null ? "-" : `${r.hour.forwarded} packets`} />
                  <Fact label="Time sending, last hour" value={fmtPct(r.hour.tx_air_pct)} title="Share of the time its transmitter was on" />
                </div>
              ) : (
                <p className="text-[13px] text-ink-faint">No answer from it yet.</p>
              )}
              <div className="text-[12px] text-ink-faint">
                {r.last_ok_at ? `Last answered ${fmtAge(r.last_ok_at)} ago${stale ? ". These are the last values it reported" : ""}` : "Never answered"}
                {admin && r.last_error ? `: ${r.last_error}` : ""}
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
