"use client";

import { useEffect, useState } from "react";

const inputCls = "h-9 w-full rounded-md border border-line bg-raised px-3 text-[13px] text-ink focus:border-accent focus:outline-none";

interface McConfig {
  enabled: boolean;
  corescope: { enabled: boolean; url: string; poll_seconds: number };
  announce: { enabled: boolean; armed: boolean; name: string; lat: number; lon: number; interval_seconds: number };
  bridge: { enabled: boolean; armed: boolean };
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
        <h2 className="eyebrow"><span className="eyebrow-bar" />MeshCore subsystem</h2>
        <p className="mt-1 text-[13px] text-ink-faint">
          Opt-in second mesh network. Off by default; a Meshtastic-only install is unaffected.
          See <code>docs/meshcore.md</code> for the full design. Phase 1b wires the CoreScope
          REST pull so a local CoreScope instance fills <code>mc_node</code>. Native MQTT
          ingest, ChiMesh/OKIMesh federation, and the announce publisher land in follow-ups.
        </p>
      </div>

      <label className="flex items-center gap-2 text-[13px] text-ink">
        <input type="checkbox" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} />
        Enable the MeshCore subsystem
      </label>

      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-[12px] text-ink-faint">CoreScope REST pull</legend>
        <label className="flex items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" checked={c.corescope.enabled} disabled={!c.enabled}
                 onChange={(e) => set("corescope", { enabled: e.target.checked })} />
          Pull MeshCore nodes from a local CoreScope instance
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1"><span className="block stat-label">CoreScope URL</span>
            <input value={c.corescope.url} disabled={!c.corescope.enabled}
                   onChange={(e) => set("corescope", { url: e.target.value })}
                   className={inputCls} placeholder="http://127.0.0.1:3200" /></label>
          <label className="space-y-1"><span className="block stat-label">Poll seconds (effective floor 60s)</span>
            <input type="number" min={5} value={c.corescope.poll_seconds} disabled={!c.corescope.enabled}
                   onChange={(e) => set("corescope", { poll_seconds: Math.max(5, Number(e.target.value) || 30) })}
                   className={inputCls} /></label>
        </div>
        <p className="text-[12px] text-ink-faint">
          Current <code>mc_node</code> row count: <strong>{nodeCount}</strong>. Updates every 10 seconds while CoreScope is enabled.
        </p>
      </fieldset>

      <fieldset className="space-y-3 rounded-md border border-line p-3">
        <legend className="px-1 text-[12px] text-ink-faint">Ingest announce (MQTT only, Phase 3)</legend>
        <p className="text-[12px] text-ink-faint">
          The announce does not transmit yet. These settings are recorded and used by the Phase 3
          publisher, which goes through a dedicated outbox with its own arm gate (Rule 2). Nothing
          publishes until that publisher ships AND the toggles below are both on.
        </p>
        <div className="flex items-center gap-4">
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
          <label className="space-y-1"><span className="block stat-label">Interval (seconds)</span>
            <input type="number" min={60} value={c.announce.interval_seconds} disabled={!c.announce.enabled}
                   onChange={(e) => set("announce", { interval_seconds: Math.max(60, Number(e.target.value) || 300) })}
                   className={inputCls} /></label>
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
