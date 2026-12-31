"use client";

import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { DashSeries } from "../meshcore/dashboard.ts";

/** One dashboard panel: a line per radio, with a legend that shows the latest value, or the one under
 * the pointer. Fills its box, and scales its text with the page so it stays readable on a TV. */
export function McDashChart({ title, t, series, colors, zone, fmt, fromZero = false }: {
  title: string; t: number[]; series: DashSeries[]; colors: Map<string, string>; zone: string; fmt: (v: number) => string; fromZero?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0, rem: 16 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox((b) => {
      const next = { w: el.clientWidth, h: el.clientHeight, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 };
      return next.w === b.w && next.h === b.h && next.rem === b.rem ? b : next;
    });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || box.w < 40 || box.h < 40 || series.length === 0) return;
    const k = box.rem / 16;
    const axis = {
      stroke: "#a4a39c", grid: { stroke: "#272725", width: 1 }, ticks: { show: false }, font: `${Math.round(12 * k)}px ui-sans-serif, system-ui`, gap: 5 * k,
    };
    const plot = new uPlot({
      width: box.w, height: box.h, padding: [6 * k, 20 * k, 0, 0], legend: { show: false },
      tzDate: (ts) => uPlot.tzDate(new Date(ts * 1000), zone),
      cursor: { y: false, drag: { x: false, y: false }, points: { size: 7 * k } },
      scales: {
        x: { time: true },
        y: { range: fromZero ? (_u, _min, max) => [0, max > 0 ? max * 1.1 : 1] : (_u, min, max) => { const pad = Math.max((max - min) * 0.15, 1); return [min - pad, max + pad]; } },
      },
      axes: [{ ...axis, size: 22 * k, space: 70 * k }, { ...axis, size: 44 * k, space: 28 * k }],
      series: [{}, ...series.map((s) => ({ label: s.label, stroke: colors.get(s.key) ?? "#a4a39c", width: 2 * k, points: { show: false } }))],
      hooks: { setCursor: [(u) => setHover(u.cursor.idx ?? null)] },
    }, [t, ...series.map((s) => s.v)] as uPlot.AlignedData, el);
    return () => { plot.destroy(); setHover(null); };
  }, [t, series, colors, zone, fromZero, box]);

  const value = (s: DashSeries) => {
    const v = hover !== null && hover < s.v.length ? s.v[hover] : s.v.findLast((x) => x !== null);
    return v === null || v === undefined ? "-" : fmt(v);
  };
  return (
    <section className="hw-dash-panel flex min-w-0 flex-col">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="hw-dash-title">{title}</h2>
        {hover !== null && t[hover] !== undefined && (
          <span className="whitespace-nowrap text-xs text-ink-faint">{new Date(t[hover]! * 1000).toLocaleString("en-US", { timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit" })}</span>
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 text-sm">
        {series.map((s) => (
          <span key={s.key} className="inline-flex min-w-0 items-center gap-1.5 text-ink-mute">
            <span className="inline-block h-0.5 w-3 flex-none" style={{ background: colors.get(s.key) }} />
            <span className="truncate">{s.label}</span><span className="font-semibold tabular-nums text-ink">{value(s)}</span>
          </span>
        ))}
      </div>
      <div className="hw-dash-plot relative mt-1 flex-1">
        <div ref={ref} className="absolute inset-0 overflow-hidden" />
        {series.length === 0 && <div className="text-sm text-ink-faint">Nothing recorded in this range.</div>}
      </div>
    </section>
  );
}
