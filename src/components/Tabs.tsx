"use client";

import { useState, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";

export interface TabDef { id: string; label: string; panel: ReactNode }

// Generic tab strip for consolidated pages. Panels are server-rendered and passed in; the
// client only toggles which one is visible (all are in the payload, so switching is instant).
//
// A panel stays MOUNTED once it has been opened, and is only hidden when another tab is active.
// The settings managers seed their form state from page-load props; unmounting a panel on switch
// and remounting it later restarted that form from the stale page-load values, so a later Save
// silently reverted earlier saves (and once re-armed TX after an admin had disarmed it).
// Panels never opened are not mounted, so their effects and fetches do not run until needed.
export function Tabs({ tabs, initial }: { tabs: TabDef[]; initial?: string }) {
  const [active, setActive] = useState(initial && tabs.some((t) => t.id === initial) ? initial : tabs[0]?.id);
  const [opened, setOpened] = useState<Set<string | undefined>>(() => new Set([active]));
  const open = (id: string) => {
    setActive(id);
    setOpened((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => open(t.id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-1.5 text-[13px] font-medium transition-colors outline-none",
              active === t.id ? "border-accent text-ink" : "border-transparent text-ink-mute hover:text-ink",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.filter((t) => opened.has(t.id)).map((t) => (
        <div key={t.id} hidden={t.id !== active}>{t.panel}</div>
      ))}
    </div>
  );
}
