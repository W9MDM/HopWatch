import { cn } from "../lib/cn.ts";
import type { Quality, Trend } from "../meshcore/links.ts";
import type { Verdict } from "../meshcore/predict.ts";

const Q: Record<Quality, [string, string]> = {
  strong: ["Strong", "border-ok/50 bg-ok/10 text-ok"], fair: ["Fair", "border-gold/50 bg-gold/10 text-gold-ink"],
  edge: ["At the edge", "border-accent-strong/50 bg-accent-strong/10 text-accent-strong"], unknown: ["No reading", "border-line-strong text-ink-faint"],
};
export function LinkQuality({ quality }: { quality: Quality }) {
  return <span className={cn("pill whitespace-nowrap", Q[quality][1])}>{Q[quality][0]}</span>;
}
export function LinkTrend({ trend, db }: { trend: Trend; db: number | null }) {
  if (trend === "unknown" || db === null) return <span className="text-ink-faint" title="Needs 20 packets in each of the last two weeks">Not enough yet</span>;
  const label = trend === "steady" ? "Steady" : trend === "better" ? "Better" : "Worse";
  return <span className={trend === "better" ? "text-ok" : trend === "worse" ? "text-accent-strong" : "text-ink-mute"}>{label}{trend === "steady" ? "" : ` by ${Math.abs(db).toFixed(1)} dB`}</span>;
}
const V: Record<Verdict, [string, string]> = { as_expected: ["As expected", "text-ink-mute"], better: ["Better", "text-ok"], worse: ["Worse", "text-accent-strong"] };
export function LinkVerdict({ verdict, db }: { verdict: Verdict | null | undefined; db: number | null | undefined }) {
  if (!verdict || db === null || db === undefined) return <span className="text-ink-faint" title="Needs a shared position at both ends">-</span>;
  return <span className={V[verdict][1]}>{V[verdict][0]}{verdict === "as_expected" ? "" : ` by ${Math.abs(db).toFixed(0)} dB`}</span>;
}
