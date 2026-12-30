"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RepeaterState } from "./RepeaterState.tsx";
import type { RepeaterState as State } from "../meshcore/repeaterstate.ts";
import type { RepeaterSettings } from "../meshcore/repeatersettings.ts";

const inp = "h-9 w-full rounded-md border border-line bg-raised px-3 text-[13px] text-ink focus:border-accent focus:outline-none";
const URL_ = "/api/v1/admin/meshcore/repeaters";

interface Row { id: string; name: string; base_url: string; enabled: boolean; has_token: boolean; state: State; last_error: string | null; node_name: string | null }
interface Form { id?: string; name: string; base_url: string; token: string; enabled: boolean }

const BLANK: Form = { name: "", base_url: "", token: "", enabled: true };

// Settings -> MeshCore -> Attached repeaters. The token goes up once and never comes back down.
export function McRepeatersManager({ meshcoreOn }: { meshcoreOn: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [s, setS] = useState<RepeaterSettings | null>(null);
  const [targets, setTargets] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async (withSettings: boolean) => {
    const r = await fetch(URL_).catch(() => null);
    if (!r?.ok) return;
    const d = (await r.json()) as { settings: RepeaterSettings; alert_targets: number; repeaters: Row[] };
    setRows(d.repeaters); setTargets(d.alert_targets);
    if (withSettings) setS(d.settings);
  }, []);
  useEffect(() => { void load(true); const t = setInterval(() => void load(false), 15_000); return () => clearInterval(t); }, [load]);

  async function post(body: unknown): Promise<{ ok: boolean; data: Record<string, any> }> {
    const r = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    return { ok: !!r?.ok, data: r ? await r.json().catch(() => ({})) : { error: "HopWatch did not answer" } };
  }
  async function submit(action: "test" | "save") {
    if (!form) return;
    setBusy(true); setMsg(null);
    const { ok, data } = await post({ action, ...form });
    setBusy(false);
    if (!ok) { setMsg({ ok: false, text: String(data.error ?? "failed") }); return; }
    if (action === "test") setMsg({ ok: true, text: `Connected to ${data.node_name ?? "the repeater"} (OpenHop ${data.version ?? "?"}), which hears ${data.neighbors} neighbor${data.neighbors === 1 ? "" : "s"}.` });
    else { setForm(null); await load(false); }
  }
  async function remove(r: Row) {
    if (!confirm(`Remove ${r.name}? This also deletes its history and events. The repeater itself is not changed.`)) return;
    await fetch(`${URL_}?id=${encodeURIComponent(r.id)}`, { method: "DELETE" });
    await load(false);
  }
  async function saveSettings() {
    setSaved(null);
    const { ok, data } = await post({ action: "settings", settings: s });
    if (ok) setS(data.settings as RepeaterSettings);
    setSaved(ok ? { ok: true, text: "Saved." } : { ok: false, text: String(data.error ?? "save failed") });
  }
  const editing = form?.id ? rows?.find((r) => r.id === form.id) : undefined;

  return (
    <div className="space-y-4">
      <section className="card space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="eyebrow"><span className="eyebrow-bar" />Attached repeaters</h2>
          {!form && <button type="button" className="btn btn-primary h-8 px-3 text-[13px]" onClick={() => { setMsg(null); setForm(BLANK); }}>Add repeater</button>}
        </div>
        <p className="text-[13px] text-ink-faint">
          Repeaters running OpenHop that HopWatch can reach over your network or a VPN. HopWatch asks each one how it is doing
          and shows it on the <Link className="text-accent-strong" href="/meshcore/repeaters">Repeaters</Link> page. It only reads:
          it never makes a repeater transmit or changes its settings.
        </p>
        {!meshcoreOn && <p className="text-[13px] text-gold-ink">MeshCore is turned off, so nothing here is checked. Turn it on under Data sources &amp; announce.</p>}

        {rows && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="data">
              <thead><tr><th>Name</th><th>Address</th><th>State</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}{r.node_name && r.node_name !== r.name && <div className="text-[11px] text-ink-faint">{r.node_name}</div>}</td>
                    <td className="mono">{r.base_url}</td>
                    <td>{r.enabled ? <RepeaterState state={r.state} /> : <span className="pill pill-off">Off</span>}{r.enabled && r.last_error && <div className="mt-1 text-[11px] text-ink-faint">{r.last_error}</div>}</td>
                    <td className="whitespace-nowrap text-right">
                      <button type="button" className="btn btn-outline h-8 px-3 text-[12px]" onClick={() => { setMsg(null); setForm({ id: r.id, name: r.name, base_url: r.base_url, token: "", enabled: r.enabled }); }}>Edit</button>{" "}
                      <button type="button" className="btn btn-outline h-8 px-3 text-[12px]" onClick={() => void remove(r)}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && rows.length === 0 && !form && <p className="text-[13px] text-ink-mute">None yet.</p>}

        {form && (
          <form className="space-y-3 rounded-md border border-line p-3" onSubmit={(e) => { e.preventDefault(); void submit("save"); }}>
            <div className="stat-label">{form.id ? `Edit ${editing?.name ?? ""}` : "New repeater"}</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1"><span className="block stat-label">Name</span>
                <input className={inp} value={form.name} maxLength={80} placeholder="North Hill" onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label className="space-y-1"><span className="block stat-label">Address of its OpenHop dashboard</span>
                <input className={inp} value={form.base_url} placeholder="http://100.64.0.10:8000" onChange={(e) => setForm({ ...form, base_url: e.target.value })} /></label>
              <label className="space-y-1 sm:col-span-2"><span className="block stat-label">API token {editing?.has_token && <span className="text-ink-faint">(leave blank to keep the saved one)</span>}</span>
                <input className={inp} type="password" autoComplete="new-password" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} /></label>
            </div>
            <p className="text-[12px] text-ink-faint">
              Make the token in the repeater&apos;s OpenHop dashboard, under Configuration, API Tokens. OpenHop has no read-only tokens, so
              this one could control the repeater: HopWatch stores it encrypted, never shows it again, and only reads with it. Over plain
              http, use a VPN or your own network, never the open internet.
            </p>
            <label className="flex items-center gap-2 text-[13px] text-ink"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Check this repeater</label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className="btn btn-primary h-9 px-4 text-[13px]" disabled={busy}>Save</button>
              <button type="button" className="btn btn-outline h-9 px-4 text-[13px]" disabled={busy} onClick={() => void submit("test")}>{busy ? "Working..." : "Test connection"}</button>
              <button type="button" className="btn h-9 px-3 text-[13px] text-ink-mute" onClick={() => setForm(null)}>Cancel</button>
            </div>
            {msg && <p className={`text-[13px] ${msg.ok ? "text-ok" : "text-accent-strong"}`}>{msg.text}</p>}
          </form>
        )}
      </section>

      {s && (
        <section className="card space-y-4">
          <h2 className="eyebrow"><span className="eyebrow-bar" />Checks and alerts</h2>
          <label className="flex items-center gap-2 text-[13px] text-ink"><input type="checkbox" checked={s.alerts} onChange={(e) => setS({ ...s, alerts: e.target.checked })} /> Alert when a repeater stops answering, comes back, reboots or refuses its token</label>
          {s.alerts && targets === 0 && (
            <p className="text-[13px] text-gold-ink">No alert destination is set up, so these alerts go nowhere yet. Add a Discord webhook under HopWatch, Notifications, Operational alerts.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            {([["poll_seconds", "Check every (seconds)", 30, 3600], ["down_after", "Failed checks before it counts as down", 1, 60], ["history_days", "Keep history for (days)", 1, 1095]] as const).map(([k, label, min, max]) => (
              <label key={k} className="space-y-1"><span className="block stat-label">{label}</span>
                <input className={inp} type="number" min={min} max={max} value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} /></label>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <button type="button" className="btn btn-primary h-9 px-4 text-[13px]" onClick={() => void saveSettings()}>Save</button>
            {saved && <span className={`text-[12px] ${saved.ok ? "text-ok" : "text-accent-strong"}`}>{saved.text}</span>}
          </div>
        </section>
      )}
    </div>
  );
}
