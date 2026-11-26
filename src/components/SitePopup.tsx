"use client";

import { Fragment, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { parsePopupBody, type Inline } from "../lib/popupmd.ts";

// Site-wide popup driven by server.ui.popup (admin: Settings -> Site popup). Shown once per
// browser per popup id: closing records the id, so changing the id re-shows it to everyone.
// Never shown under /admin or inside a kiosk embed (?embed=1), where no one can close it.
const STORAGE_KEY = "hopwatch_popup_dismissed";

function Inlines({ c }: { c: Inline[] }) {
  return (
    <>
      {c.map((n, i) => {
        if (n.t === "b") return <strong key={i} className="text-ink">{n.v}</strong>;
        if (n.t === "del") return <del key={i} className="text-ink-faint">{n.v}</del>;
        if (n.t === "a") return <a key={i} href={n.href} target="_blank" rel="sponsored noopener noreferrer" className="text-accent hover:underline">{n.v}</a>;
        return <Fragment key={i}>{n.v}</Fragment>;
      })}
    </>
  );
}

export function SitePopup({ id, title, body }: { id: string; title: string; body: string }) {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (pathname.startsWith("/admin")) return;
    let embed = false;
    let seen = false;
    try {
      embed = new URLSearchParams(window.location.search).get("embed") === "1";
      seen = localStorage.getItem(STORAGE_KEY) === id;
    } catch { /* storage blocked: show it; closing still works for this page view */ }
    if (embed || seen) return;
    const t = setTimeout(() => setOpen(true), 800); // let the page paint first
    return () => clearTimeout(t);
  }, [id, pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function close() {
    setOpen(false);
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* ignore */ }
  }

  if (!open) return null;
  const blocks = parsePopupBody(body);
  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/70 p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title || "Announcement"}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-[640px] flex-col overflow-hidden rounded-xl border border-line-strong bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          {title ? <h2 className="eyebrow"><span className="eyebrow-bar" />{title}</h2> : <span />}
          <button type="button" onClick={close} aria-label="Close" className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-xl leading-none text-ink-mute hover:bg-raised hover:text-ink">×</button>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-4 text-[13px] leading-relaxed text-ink-mute">
          {blocks.map((b, i) => {
            if (b.t === "h") return <h3 key={i} className="pt-2 text-[12px] font-bold uppercase tracking-wider text-ink-mute first:pt-0"><Inlines c={b.c} /></h3>;
            if (b.t === "ul") return <ul key={i} className="list-disc space-y-1 pl-5 marker:text-accent">{b.items.map((it, j) => <li key={j}><Inlines c={it} /></li>)}</ul>;
            return <p key={i}><Inlines c={b.c} /></p>;
          })}
        </div>
        <div className="flex justify-end border-t border-line px-5 py-3">
          <button type="button" onClick={close} className="btn btn-outline h-8 px-4 text-[12px]">Close</button>
        </div>
      </div>
    </div>
  );
}
