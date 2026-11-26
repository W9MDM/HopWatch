"use client";

import { useState } from "react";
import type { PopupConfig } from "../lib/popupmd.ts";

const inputCls = "h-9 w-full rounded-md border border-line bg-raised px-3 text-[13px] text-ink focus:border-accent focus:outline-none";

// Settings -> Site popup. Patches only server.ui.popup via /api/v1/admin/popup.
export function SitePopupManager({ initial }: { initial: PopupConfig }) {
  const [p, setP] = useState<PopupConfig>(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (patch: Partial<PopupConfig>) => setP({ ...p, ...patch });

  async function save() {
    setMsg(null); setErr(null);
    const r = await fetch("/api/v1/admin/popup", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p),
    });
    if (r.ok) setMsg("Saved. Live on the next page load.");
    else setErr((await r.json().catch(() => ({}))).error ?? "save failed");
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="eyebrow"><span className="eyebrow-bar" />Site popup</h2>
        <p className="mt-1 text-[13px] text-ink-faint">
          A popup shown once per browser on every page (never in /admin or kiosk embeds). Change the ID to show a new
          popup to people who closed the old one. It turns itself off after the last day.
        </p>
      </div>
      <label className="flex items-center gap-2 text-[13px] text-ink">
        <input type="checkbox" checked={p.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Show the popup
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1"><span className="block stat-label">Popup ID</span>
          <input value={p.id} onChange={(e) => set({ id: e.target.value })} className={inputCls} placeholder="black-friday-2026" /></label>
        <label className="space-y-1"><span className="block stat-label">Title</span>
          <input value={p.title} onChange={(e) => set({ title: e.target.value })} className={inputCls} /></label>
        <label className="space-y-1"><span className="block stat-label">Last day shown (YYYY-MM-DD, UTC)</span>
          <input value={p.until} onChange={(e) => set({ until: e.target.value })} className={inputCls} placeholder="blank = no end date" /></label>
      </div>
      <label className="block space-y-1"><span className="block stat-label">Body</span>
        <textarea
          value={p.body}
          onChange={(e) => set({ body: e.target.value })}
          className="mono min-h-[280px] w-full rounded-md border border-line bg-raised p-3 text-[12px] text-ink focus:border-accent focus:outline-none"
        />
        <span className="block text-[11px] text-ink-faint">
          Markdown subset: <code>### heading</code>, <code>- bullet</code>, <code>**bold**</code>, <code>~~strike~~</code>,{" "}
          <code>[text](https://...)</code>. HTML is shown as plain text. Links open in a new tab.
        </span>
      </label>
      <div className="flex items-center gap-3">
        <button className="btn btn-primary h-9 px-4 text-[13px]" onClick={save}>Save popup</button>
        {msg && <span className="text-[12px] text-ok">{msg}</span>}
        {err && <span className="text-[12px] text-accent-strong">{err}</span>}
      </div>
    </section>
  );
}
