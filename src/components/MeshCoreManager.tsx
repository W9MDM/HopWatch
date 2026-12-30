"use client";

import { useEffect, useState } from "react";
import type { PredictSettings } from "../meshcore/predict.ts";

const inputCls = "h-9 w-full rounded-md border border-line bg-raised px-3 text-[13px] text-ink focus:border-accent focus:outline-none";

interface McCoreScopeSource { id: string; name: string; url: string; enabled: boolean; timeout_seconds?: number }

interface McConfig {
  enabled: boolean;
  corescope: { enabled: boolean; url: string; poll_seconds: number; sources?: McCoreScopeSource[] };
  ingest: { enabled: boolean; broker_url: string; topic_filter: string; store_packets: boolean; packet_days: number };
  announce: {
    enabled: boolean; armed: boolean; dry_run: boolean;
    name: string; lat: number; lon: number; interval_seconds: number;
    broker_url: string; iata: string; topic: string;
  };
  bridge: { enabled: boolean; armed: boolean };
  predict: PredictSettings;
}

interface AnnounceLogRow {
  sent_at: string; broker_url: string; topic: string; packet_bytes: number; dry_run: number;
  outcome: string; error_message: string | null;
}

interface AnnounceState {
  identity: { pubkey: string; created_at: string } | null;
  log: AnnounceLogRow[];
}

// Settings -> MeshCore. Edits meshcore.* in config_overrides. Phase 1b: master switch, CoreScope
// poll target, announce identity + hard arm gate. ChiMesh / OKIMesh broker rows and the actual
// announce publisher land in Phase 2 / Phase 3.
export function MeshCoreManager({ initial, initialNodeCount }: { initial: McConfig; initialNodeCount: number }) {
  const [c, setC] = useState<McConfig>(initial);
  const [nodeCount, setNodeCount] = useState<number>(initialNodeCount);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const set = <K extends keyof McConfig>(k: K, patch: Partial<McConfig[K]>) =>
    setC({ ...c, [k]: { ...(c[k] as object), ...patch } as McConfig[K] });

  // Light-polling refresh of the node count so an admin can watch rows land after flipping the
  // CoreScope switch, without reloading the whole settings page.
  useEffect(() => {
    if (!c.enabled || !c.corescope.enabled) return;
    const t = setInterval(async () => {
      try {
        const r = await fetch("/api/v1/admin/meshcore");
        if (r.ok) setNodeCount(((await r.json()) as { node_count: number }).node_count);
      } catch { /* ignore */ }
    }, 10_000);
    return () => clearInterval(t);
  }, [c.enabled, c.corescope.enabled]);

  async function save() {
    setMsg(null); setErr(null);
    const r = await fetch("/api/v1/admin/meshcore", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ meshcore: c }),
    });
    if (r.ok) setMsg("Saved. Worker reloads within 60 seconds.");
    else setErr((await r.json().catch(() => ({}))).error ?? "save failed");
  }

  return (
    <section className="card space-y-5">
      <div>
        <h2 className="eyebrow"><span className="eyebrow-bar" />MeshCore data sources &amp; announce</h2>
        <p className="mt-1 text-[13px] text-ink-faint">
          Everything HopWatch does with MeshCore. Off by default. See <code>docs/meshcore.md</code>.
        </p>
      </div>

      <label className="flex items-center gap-2 text-[13px] text-ink">
        <input type="checkbox" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} />
        Turn MeshCore on
      </label>

      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-[12px] text-ink-faint">CoreScope (node lists)</legend>
        <label className="flex items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" checked={c.corescope.enabled} disabled={!c.enabled}
                 onChange={(e) => set("corescope", { enabled: e.target.checked })} />
          Poll one or more CoreScope instances for MeshCore nodes
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1"><span className="block stat-label">Poll seconds (effective floor 60s)</span>
            <input type="number" min={5} value={c.corescope.poll_seconds} disabled={!c.corescope.enabled}
                   onChange={(e) => set("corescope", { poll_seconds: Math.max(5, Number(e.target.value) || 30) })}
                   className={inputCls} /></label>
        </div>
        <CoreScopeSourcesEditor
          disabled={!c.corescope.enabled}
          legacyUrl={c.corescope.url}
          sources={c.corescope.sources ?? []}
          onChange={(sources) => set("corescope", { sources })}
        />
        <p className="text-[12px] text-ink-faint">
          One row per source. Add a peer CoreScope (ChiMesh, OKIMesh) with a short id slug; nodes
          it reports are stored as a parallel <code>mc_node</code> row keyed by
          <code>(pubkey, source_id)</code>, never overwriting the local one. If the list is
          empty, the legacy single URL above is polled as <code>id=local</code>.
        </p>
        <p className="text-[12px] text-ink-faint">
          Current <code>mc_node</code> row count: <strong>{nodeCount}</strong>. Updates every 10 seconds while CoreScope is enabled.
        </p>
      </fieldset>

      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-[12px] text-ink-faint">MeshCore MQTT feed</legend>
        <p className="text-[12px] text-ink-faint">
          Subscribe to a MeshCore MQTT broker (ours, ChiMesh, OKIMesh, DutchMeshCore, ...) and
          decode the ADVERTs peers publish on <code>meshcore/#</code>. Each verified ADVERT
          upserts a row in <code>mc_node</code> with <code>source=mqtt</code>. Idempotent: the
          same packet arriving twice is a no-op. Does not transmit; strictly a reader.
        </p>
        <label className="flex items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" checked={c.ingest.enabled} disabled={!c.enabled}
                 onChange={(e) => set("ingest", { enabled: e.target.checked })} />
          Subscribe to a MeshCore MQTT broker
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1"><span className="block stat-label">Broker URL</span>
            <input value={c.ingest.broker_url} disabled={!c.ingest.enabled}
                   onChange={(e) => set("ingest", { broker_url: e.target.value })}
                   className={inputCls} placeholder="mqtt://127.0.0.1:1883" /></label>
          <label className="space-y-1"><span className="block stat-label">Topic filter</span>
            <input value={c.ingest.topic_filter} disabled={!c.ingest.enabled}
                   onChange={(e) => set("ingest", { topic_filter: e.target.value })}
                   className={inputCls} placeholder="meshcore/#" /></label>
          <label className="flex items-center gap-2 self-end pb-2 text-[13px] text-ink">
            <input type="checkbox" checked={c.ingest.store_packets} disabled={!c.ingest.enabled}
                   onChange={(e) => set("ingest", { store_packets: e.target.checked })} />
            Save which station heard each packet, and how well
          </label>
          <label className="space-y-1"><span className="block stat-label">Keep saved packets for (days)</span>
            <input type="number" min={1} max={1095} value={c.ingest.packet_days} disabled={!c.ingest.enabled || !c.ingest.store_packets}
                   onChange={(e) => set("ingest", { packet_days: Math.min(1095, Math.max(1, Math.round(Number(e.target.value)) || 365)) })}
                   className={inputCls} /></label>
        </div>
      </fieldset>

      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-[12px] text-ink-faint">Announce HopWatch on MeshCore maps (MQTT only, never over the air)</legend>
        <p className="text-[12px] text-ink-faint">
          Publish a signed MeshCore ADVERT identifying this HopWatch ingest so peer observers see
          it on their maps. Off by default. Three gates in series: <code>enabled</code> schedules
          the job, <code>armed</code> permits real publishes, <code>dry_run</code> (default on)
          composes and logs but does not actually publish. An un-armed announce is always dry-run.
        </p>
        <div className="flex items-center gap-4 flex-wrap">
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={c.announce.enabled} disabled={!c.enabled}
                   onChange={(e) => set("announce", { enabled: e.target.checked })} />
            Enable the announce
          </label>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={c.announce.armed} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { armed: e.target.checked })} />
            Armed (hard gate)
          </label>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={c.announce.dry_run} disabled={!c.announce.armed}
                   onChange={(e) => set("announce", { dry_run: e.target.checked })} />
            Dry run (log only, do not publish)
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="space-y-1 sm:col-span-2"><span className="block stat-label">Ingest identity name</span>
            <input value={c.announce.name} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { name: e.target.value })} className={inputCls} /></label>
          <label className="space-y-1"><span className="block stat-label">Latitude</span>
            <input type="number" step="0.000001" value={c.announce.lat} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { lat: Number(e.target.value) || 0 })} className={inputCls} /></label>
          <label className="space-y-1"><span className="block stat-label">Longitude</span>
            <input type="number" step="0.000001" value={c.announce.lon} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { lon: Number(e.target.value) || 0 })} className={inputCls} /></label>
          <label className="space-y-1"><span className="block stat-label">Interval (seconds, min 60)</span>
            <input type="number" min={60} value={c.announce.interval_seconds} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { interval_seconds: Math.max(60, Number(e.target.value) || 300) })}
                   className={inputCls} /></label>
          <label className="space-y-1 sm:col-span-2"><span className="block stat-label">Broker URL</span>
            <input value={c.announce.broker_url} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { broker_url: e.target.value })}
                   className={inputCls} placeholder="mqtt://127.0.0.1:1883" /></label>
          <label className="space-y-1"><span className="block stat-label">IATA region</span>
            <input value={c.announce.iata} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { iata: e.target.value.toUpperCase() })}
                   className={inputCls} placeholder="VPZ" maxLength={6} /></label>
          <label className="space-y-1 sm:col-span-3"><span className="block stat-label">Topic (blank = meshcore/&lt;IATA&gt;/&lt;pubkey&gt;/packets)</span>
            <input value={c.announce.topic} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { topic: e.target.value })}
                   className={inputCls} placeholder="" /></label>
        </div>
        <AnnounceOps enabled={c.enabled} />
      </fieldset>

      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-[12px] text-ink-faint">Link predictions</legend>
        <p className="text-[12px] text-ink-faint">What the Links page assumes about both ends when it predicts a link from terrain. Adverts do not say, so use what is typical in your area.</p>
        <div className="grid gap-3 sm:grid-cols-5">
          {([["tx_power_dbm", "Transmit power (dBm)", 0, 37], ["antenna_gain_dbi", "Antenna gain (dBi)", -10, 20], ["antenna_height_m", "Antenna height (m)", 1, 500], ["noise_floor_dbm", "Noise floor (dBm)", -130, -60], ["freq_mhz", "Frequency (MHz)", 100, 3000]] as const).map(([k, label, min, max]) => (
            <label key={k} className="space-y-1"><span className="block stat-label">{label}</span>
              <input type="number" step="any" min={min} max={max} value={c.predict[k]} className={inputCls}
                     onChange={(e) => set("predict", { [k]: Number(e.target.value) })} /></label>
          ))}
        </div>
      </fieldset>

      <div className="flex items-center gap-3">
        <button className="btn btn-primary h-9 px-4 text-[13px]" onClick={save} type="button">Save</button>
        {msg && <span className="text-[12px] text-ok">{msg}</span>}
        {err && <span className="text-[12px] text-accent-strong">{err}</span>}
      </div>
    </section>
  );
}

/** A source's fetch timeout, clamped to the schema's 5..50 seconds (blank means the default 10). */
function clampTimeout(v: number | undefined): number {
  return Number.isFinite(v) ? Math.min(50, Math.max(5, Math.round(v as number))) : 10;
}

// CoreScope sources editor. One row per CoreScope instance to poll; the first row usually points
// at 127.0.0.1:3200 (local), later rows at peer observatories like ChiMesh / OKIMesh. The id is a
// short slug used as mc_node.source_id so one pubkey can have a row per source without collision.
function CoreScopeSourcesEditor({ disabled, legacyUrl, sources, onChange }: {
  disabled: boolean; legacyUrl: string;
  sources: McCoreScopeSource[]; onChange: (s: McCoreScopeSource[]) => void;
}) {
  const update = (i: number, patch: Partial<McCoreScopeSource>) =>
    onChange(sources.map((s, j) => (i === j ? { ...s, ...patch } : s)));
  const remove = (i: number) => onChange(sources.filter((_, j) => j !== i));
  const add = () => onChange([
    ...sources,
    sources.length === 0
      ? { id: "local", name: "Local", url: legacyUrl || "http://127.0.0.1:3200", enabled: true, timeout_seconds: 10 }
      : { id: "", name: "", url: "", enabled: true, timeout_seconds: 10 },
  ]);
  return (
    <div className="space-y-2">
      <div className="stat-label">Sources</div>
      {sources.length === 0 && (
        <div className="text-[12px] text-ink-mute">
          No sources configured. Click Add source to add one; until then the legacy URL (
          <code className="mono">{legacyUrl || "http://127.0.0.1:3200"}</code>) is polled as
          <code> id=local</code>.
        </div>
      )}
      {sources.map((s, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[6rem_8rem_1fr_5.5rem_auto_auto] items-center">
          <input className={inputCls} placeholder="id" value={s.id} disabled={disabled}
                 maxLength={32}
                 onChange={(e) => update(i, { id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })} />
          <input className={inputCls} placeholder="Display name" value={s.name} disabled={disabled}
                 onChange={(e) => update(i, { name: e.target.value })} />
          <input className={inputCls} placeholder="http://host:3200" value={s.url} disabled={disabled}
                 onChange={(e) => update(i, { url: e.target.value })} />
          <label className="flex items-center gap-1 text-[12px] text-ink-mute" title="Fetch timeout in seconds (5 to 50). Raise it for a slow peer.">
            <input className={inputCls} type="number" min={5} max={50} placeholder="10" disabled={disabled}
                   value={s.timeout_seconds ?? ""}
                   onChange={(e) => update(i, { timeout_seconds: e.target.value === "" ? undefined : Number(e.target.value) })}
                   onBlur={() => update(i, { timeout_seconds: clampTimeout(s.timeout_seconds) })} />
            s
          </label>
          <label className="flex items-center gap-1 text-[12px] text-ink">
            <input type="checkbox" checked={s.enabled} disabled={disabled}
                   onChange={(e) => update(i, { enabled: e.target.checked })} />
            on
          </label>
          <button type="button" className="btn h-8 px-3 text-[12px]" disabled={disabled}
                  onClick={() => remove(i)}>Remove</button>
        </div>
      ))}
      <button type="button" className="btn h-8 px-3 text-[12px]" disabled={disabled} onClick={add}>
        Add source
      </button>
    </div>
  );
}

// Announce identity + test runner + audit log. Lives inside the MeshCoreManager fieldset so the
// admin can see the public key, trigger a one-shot send, and watch the log light up without
// leaving the tab.
function AnnounceOps({ enabled }: { enabled: boolean }) {
  const [state, setState] = useState<AnnounceState>({ identity: null, log: [] });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const r = await fetch("/api/v1/admin/meshcore/announce");
      if (r.ok) setState((await r.json()) as AnnounceState);
    } catch { /* ignore */ }
  };

  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => { void refresh(); }, 15_000);
    return () => clearInterval(t);
  }, [enabled]);

  async function act(action: "regenerate" | "test") {
    setBusy(action); setMsg(null); setErr(null);
    try {
      const r = await fetch("/api/v1/admin/meshcore/announce", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }),
      });
      const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (r.ok) setMsg(action === "regenerate"
        ? `New keypair generated (pubkey ${String(body.pubkey ?? "").slice(0, 16)}...)`
        : `Announce ${String(body.outcome ?? "?")} ${body.bytes ?? 0}B to ${body.topic ?? ""}${body.error ? ` - ${body.error}` : ""}`);
      else setErr(String((body as { error?: string }).error ?? "action failed"));
      await refresh();
    } finally { setBusy(null); }
  }

  const ageStr = (iso: string) => {
    const ms = Date.now() - new Date(iso.replace(" ", "T") + "Z").getTime();
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };

  return (
    <div className="space-y-3 border-t border-line pt-3">
      <div className="text-[12px] text-ink-faint">
        Ingest identity keypair (ed25519).{" "}
        {state.identity ? (
          <>Public key <code className="mono">{state.identity.pubkey.slice(0, 16)}...</code>, created {ageStr(state.identity.created_at)}.</>
        ) : "Not generated yet; the worker creates one on the first announce."}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn h-8 px-3 text-[12px]" onClick={() => void act("regenerate")} disabled={!!busy}>
          {busy === "regenerate" ? "Generating..." : state.identity ? "Regenerate keypair" : "Generate keypair"}
        </button>
        <button type="button" className="btn btn-primary h-8 px-3 text-[12px]" onClick={() => void act("test")} disabled={!!busy || !enabled}>
          {busy === "test" ? "Sending..." : "Send test announce now"}
        </button>
        {msg && <span className="text-[12px] text-ok">{msg}</span>}
        {err && <span className="text-[12px] text-accent-strong">{err}</span>}
      </div>
      {state.log.length > 0 && (
        <div className="space-y-1 text-[12px]">
          <div className="stat-label">Recent announces</div>
          <ul className="space-y-0.5">
            {state.log.slice(0, 10).map((r, i) => (
              <li key={i} className="flex gap-3">
                <span className="text-ink-faint w-16">{ageStr(r.sent_at)}</span>
                <span className={r.outcome === "sent" ? "text-ok" : r.outcome === "dry_run" ? "text-ink-mute" : "text-accent-strong"}>
                  {r.outcome}
                </span>
                <span className="text-ink-faint">{r.packet_bytes}B</span>
                <code className="mono text-ink-mute truncate">{r.topic}</code>
                {r.error_message && <span className="text-accent-strong truncate">{r.error_message}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
