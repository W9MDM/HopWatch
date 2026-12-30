import { moduleDenied } from "../../../components/ModuleGate.tsx";
import { effectiveConfig } from "../../../db/appsettings.ts";
import { listObservers, listReceptions } from "../../../db/mcpackets.ts";
import { fmtAge, fmtLocal, fmtRssi, fmtSnr } from "../../../lib/format.ts";
import { payloadName } from "../../../meshcore/reception.ts";
import { AutoRefresh } from "../../../components/AutoRefresh.tsx";
import { DbError } from "../../../components/DbError.tsx";
import { NetworkTag } from "../../../components/NetworkTag.tsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "MeshCore packets heard" };

export default async function McPacketsPage() {
  const denied = await moduleDenied("meshcore"); if (denied) return denied;
  let stations, rows, cfg;
  try {
    [stations, rows, cfg] = await Promise.all([listObservers(), listReceptions(100), effectiveConfig()]);
  } catch (e) {
    return <DbError error={e} />;
  }
  const mc = cfg.meshcore;
  const saving = mc.enabled && mc.ingest.enabled && mc.ingest.store_packets;
  const key = (k: string) => <span className="mono">{k.slice(0, 8)}</span>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="eyebrow"><span className="eyebrow-bar" />Packets heard<NetworkTag network="meshcore" /></h1>
        <AutoRefresh intervalMs={30000} />
      </div>
      <p className="text-[13px] text-ink-faint">
        Every MeshCore packet our stations heard over the air, and how well. A packet that arrives by several routes is
        listed once for each. HopWatch does not keep what packets say.
      </p>
      {!saving && <p className="text-[13px] text-gold-ink">Saving is turned off, so nothing new is added here.</p>}

      <div className="card overflow-x-auto">
        <h2 className="eyebrow mb-3"><span className="eyebrow-bar" />Stations</h2>
        <table className="data">
          <thead><tr><th>Station</th><th>Region</th><th>Heard, last 24 hours</th><th>With no relay</th><th>Last packet</th></tr></thead>
          <tbody>
            {stations.length === 0 && <tr><td colSpan={5} className="text-ink-faint">No station has reported a packet yet.</td></tr>}
            {stations.map((s) => (
              <tr key={s.pubkey}>
                <td title={s.pubkey}>{s.name ?? key(s.pubkey)}</td><td className="text-ink-mute">{s.region ?? "-"}</td>
                <td className="tabular-nums">{s.day}</td><td className="tabular-nums">{s.day_direct}</td>
                <td className="text-ink-mute">{fmtAge(s.last_heard_at)} ago</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="eyebrow mb-1"><span className="eyebrow-bar" />Latest</h2>
        <p className="mb-3 text-[12px] text-ink-faint">
          The signal belongs to the radio named under Heard from: the last relay, or the sender when there was none. Only adverts name their sender.
        </p>
        <table className="data">
          <thead><tr><th>When</th><th>Station</th><th>Type</th><th>Sender</th><th>Relays</th><th>Heard from</th><th>Signal</th><th>SNR</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="text-ink-faint">Nothing yet.</td></tr>}
            {rows.map((r) => {
              const sender = r.sender_pubkey ? r.sender_name ?? key(r.sender_pubkey) : null;
              return (
                <tr key={r.id}>
                  <td className="whitespace-nowrap text-ink-mute">{fmtLocal(r.heard_at, cfg.server.local_timezone)}</td>
                  <td>{r.observer_name ?? key(r.observer_pubkey)}</td>
                  <td>{payloadName(r.payload_type)}</td>
                  <td>{sender ?? <span className="text-ink-faint">not named</span>}</td>
                  <td className="tabular-nums">{r.hops ?? "-"}</td>
                  <td>{r.hops === null ? <span className="text-ink-faint">unknown</span> : r.via_hash ? r.via_name ?? <span className="mono" title="Start of the relay's key. No single known repeater matches it.">{r.via_hash}</span> : sender ?? <span className="text-ink-faint">the sender</span>}</td>
                  <td className="tabular-nums">{fmtRssi(r.rssi)}</td><td className="tabular-nums">{fmtSnr(r.snr)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
