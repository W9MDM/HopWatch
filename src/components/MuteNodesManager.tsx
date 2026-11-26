"use client";

import { useEffect, useState } from "react";

const inputCls = "h-9 w-full rounded-md border border-line bg-raised px-3 text-[13px] text-ink focus:border-accent focus:outline-none";

interface MutedNode { node_id: number; hex: string; long_name: string | null; short_name: string | null }

// Settings -> Muted nodes. Edits ingest.mute_nodes. Stronger than the display mute at
// /admin/mute: packets from a listed node are dropped at the ingest door so nothing updates,
// nothing triggers, nothing appears on the map.
export function MuteNodesManager() {
  const [nodes, setNodes] = useState<MutedNode[]>([]);
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void (async () => {
      const r = await fetch("/api/v1/admin/mute-nodes");
      if (r.ok) setNodes(((await r.json()) as { nodes: MutedNode[] }).nodes);
      setLoaded(true);
    })();
  }, []);

  function addDraft() {
    setMsg(null); setErr(null);
    const parts = draft.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const next = [...nodes];
    for (const p of parts) {
      const hex = p.startsWith("!") ? p.toLowerCase() : "!" + p.replace(/^0x/i, "").toLowerCase();
      const n = Number.parseInt(hex.slice(1), 16);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (next.some((x) => x.node_id === n)) continue;
      next.push({ node_id: n, hex: "!" + n.toString(16).padStart(8, "0"), long_name: null, short_name: null });
    }
    setNodes(next);
    setDraft("");
  }

  function remove(id: number) {
    setMsg(null); setErr(null);
    setNodes(nodes.filter((n) => n.node_id !== id));
  }

  async function save() {
    setMsg(null); setErr(null);
    const r = await fetch("/api/v1/admin/mute-nodes", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ nodes: nodes.map((n) => n.node_id) }),
    });
    if (r.ok) setMsg("Saved. Ingest reloads within 5 seconds.");
    else setErr((await r.json().catch(() => ({}))).error ?? "save failed");
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="eyebrow"><span className="eyebrow-bar" />Muted nodes</h2>
        <p className="mt-1 text-[13px] text-ink-faint">
          Drop packets from these nodes at the ingest door. Nothing gets stored, no reception
          is recorded, no auto-responder or welcome or nudge fires, and the node never appears
          on the map. Stronger than the display mute at <code>/admin/mute</code>, which only
          hides a node from default views. Enter one or more ids separated by comma or space
          ("!de377a07" or the decimal form).
        </p>
      </div>
      <div className="flex items-center gap-2">
        <input
          value={draft} onChange={(e) => setDraft(e.target.value)}
          placeholder="!de377a07, !a1b2c3d4"
          className={inputCls + " max-w-md"}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addDraft(); } }}
        />
        <button className="btn h-9 px-3 text-[13px]" onClick={addDraft} type="button">Add</button>
      </div>
      {loaded && nodes.length === 0 ? (
        <p className="text-[12px] text-ink-faint">No nodes muted.</p>
      ) : (
        <ul className="space-y-1">
          {nodes.map((n) => (
            <li key={n.node_id} className="flex items-center gap-3 text-[13px] text-ink">
              <code className="mono">{n.hex}</code>
              <span className="text-ink-faint">
                {n.long_name ? `${n.long_name}${n.short_name ? ` (${n.short_name})` : ""}` : "unknown node"}
              </span>
              <button className="btn h-7 px-2 text-[12px] ml-auto" onClick={() => remove(n.node_id)} type="button">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-3">
        <button className="btn btn-primary h-9 px-4 text-[13px]" onClick={save} type="button">Save</button>
        {msg && <span className="text-[12px] text-ok">{msg}</span>}
        {err && <span className="text-[12px] text-accent-strong">{err}</span>}
      </div>
    </section>
  );
}
