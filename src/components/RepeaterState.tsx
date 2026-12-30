import { cn } from "../lib/cn.ts";
import type { RepeaterState as State } from "../meshcore/repeaterstate.ts";

const LABEL: Record<State, string> = { up: "Up", down: "Not answering", auth: "Token refused", unknown: "Waiting" };
const TONE: Record<State, string> = {
  up: "border-ok/50 bg-ok/10 text-ok", down: "border-accent-strong/50 bg-accent-strong/10 text-accent-strong",
  auth: "border-gold/50 bg-gold/10 text-gold-ink", unknown: "border-line-strong text-ink-faint",
};

export function RepeaterState({ state }: { state: State }) {
  return <span className={cn("pill", TONE[state])}>{LABEL[state]}</span>;
}

/** 93784 -> "1d 2h". For uptimes, where the two largest units are enough. */
export function fmtUptime(s: number | null | undefined): string {
  if (s === null || s === undefined || s < 0) return "-";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** 0.234 -> "0.23%". Air time is often well under 1%, where one decimal would read as 0. */
export function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined) return "-";
  return `${v < 10 ? v.toFixed(2) : v.toFixed(1)}%`;
}
