"use client";

import { useState, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";

export interface TabDef { id: string; label: string; panel: ReactNode; group?: string }

/** A labeled row of tabs. `note` is shown above whichever of the group's panels is open. */
export interface TabGroup { id: string; label: string; note?: string }

// Generic tab strip for consolidated pages. Panels are server-rendered and passed in; the
// client only toggles which one is visible (all are in the payload, so switching is instant).
//
// With `groups`, tabs are laid out one labeled row per group and the open panel says which group it
// belongs to, so a page that mixes subsystems (settings: Meshtastic and MeshCore) never leaves you
// guessing which one you are changing.
//
// A panel stays MOUNTED once it has been opened, and is only hidden when another tab is active.
// The settings managers seed their form state from page-load props; unmounting a panel on switch
// and remounting it later restarted that form from the stale page-load values, so a later Save
// silently reverted earlier saves (and once re-armed TX after an admin had disarmed it).
// Panels never opened are not mounted, so their effects and fetches do not run until needed.
export function Tabs({ tabs, initial, groups }: { tabs: TabDef[]; initial?: string; groups?: TabGroup[] }) {
  const [active, setActive] = useState(initial && tabs.some((t) => t.id === initial) ? initial : tabs[0]?.id);
  const [opened, setOpened] = useState<Set<string | undefined>>(() => new Set([active]));
  const open = (id: string) => {
    setActive(id);
    setOpened((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };
  const button = (t: TabDef) => (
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
  );
  const activeGroup = groups?.find((g) => g.id === tabs.find((t) => t.id === active)?.group);
  return (
    <div className="space-y-4">
      {groups ? (
        <div className="space-y-2">
          {groups.map((g) => (
            <div key={g.id} role="group" aria-label={g.label} className="flex flex-col gap-1 border-b border-line md:flex-row md:items-end md:gap-3">
              <span className={cn("stat-label flex-none md:w-24 md:pb-2", activeGroup?.id === g.id && "text-ink")}>{g.label}</span>
              <div className="flex flex-wrap gap-1">{tabs.filter((t) => t.group === g.id).map(button)}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1 border-b border-line">{tabs.map(button)}</div>
      )}
      {activeGroup?.note && (
        <p className="text-[13px] text-ink-mute"><span className="font-semibold text-ink">{activeGroup.label}:</span> {activeGroup.note}</p>
      )}
      {tabs.filter((t) => opened.has(t.id)).map((t) => (
        <div key={t.id} hidden={t.id !== active}>{t.panel}</div>
      ))}
    </div>
  );
}
