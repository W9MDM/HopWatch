"use client";

import { useEffect, useState } from "react";

interface CoreScopeSource { id: string; name: string; url: string; enabled: boolean; loopback?: boolean }

// Embedded CoreScope dashboard. One picker at the top, one big iframe below filling the viewport
// under the HopWatch header/nav. Remembers the last picked source per-viewer via localStorage so
// an admin's choice sticks across page loads.
export function CoreScopeViewer({ sources, subsystemOn }: { sources: CoreScopeSource[]; subsystemOn: boolean }) {
  const [sel, setSel] = useState<string>(() => {
    // Default to id='local' (our own CoreScope at corescope.example.com) when it is present and
    // reachable; fall back to the first non-loopback source, then any source. This keeps the
    // picker showing HopWatch data by default rather than a peer network's.
    const ours = sources.find((s) => s.id === "local" && !s.loopback);
    const firstReachable = sources.find((s) => !s.loopback);
    return (ours ?? firstReachable ?? sources[0])?.id ?? "";
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem("hopwatch_corescope_source");
      if (saved && sources.some((s) => s.id === saved)) setSel(saved);
    } catch { /* ignore */ }
  }, [sources]);

  const current = sources.find((s) => s.id === sel) ?? sources[0];

  function choose(id: string) {
    setSel(id);
    try { localStorage.setItem("hopwatch_corescope_source", id); } catch { /* ignore */ }
  }

  if (!subsystemOn || sources.length === 0) {
    return (
      <div className="card text-[13px] text-ink-faint">
        MeshCore CoreScope is not configured. Enable the subsystem and add at least one CoreScope
        source under <code>/admin/settings</code> &rarr; MeshCore &rarr; CoreScope REST pull.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="stat-label">Source</span>
        <select
          className="h-8 rounded-md border border-line bg-raised px-2 text-[12px] text-ink"
          value={current?.id ?? ""}
          onChange={(e) => choose(e.target.value)}
        >
          {sources.map((s) => (
            <option key={s.id} value={s.id} disabled={s.loopback}>
              {s.name || s.id}{s.loopback ? " (loopback - not reachable from browser)" : ""}
            </option>
          ))}
        </select>
        {current && (
          <a
            href={current.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[12px] text-ink-faint hover:text-ink underline-offset-2 hover:underline"
          >
            open {new URL(current.url).hostname} in a new tab &rarr;
          </a>
        )}
      </div>
      {current && !current.loopback ? (
        <iframe
          key={current.id}
          // Open directly on the Live map tab. CoreScope's own nav lets the viewer switch to
          // Home/Packets/Nodes from inside the iframe; defaulting to /live#/live gets the most
          // useful view in front of them without an extra click. The `#/live` hash is CoreScope's
          // own client-side route for the live tab inside the /live page, so the embedded page
          // lands on the live map rather than whatever hash CoreScope last remembered.
          src={`${current.url.replace(/\/+$/, "")}/live#/live`}
          title={`CoreScope live map - ${current.name || current.id}`}
          className="h-[calc(100vh-240px)] min-h-[520px] w-full rounded-xl border border-line bg-canvas"
          // sandbox omitted intentionally - CoreScope needs scripts and same-origin fetches to its
          // own API; without sandbox the embedded page behaves identically to opening it directly.
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      ) : current?.loopback ? (
        <div className="card text-[13px] text-ink-faint">
          Source <strong>{current.name || current.id}</strong> is a loopback URL
          (<code>{current.url}</code>). Your browser cannot reach another machine's localhost. Pick
          a different source above, or add a public URL for this CoreScope under
          <code>/admin/settings</code>.
        </div>
      ) : null}
    </div>
  );
}
