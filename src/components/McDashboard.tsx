"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { convertTemp, fmtAge, fmtNum, fmtSnr, tempUnitLabel, type TempUnit } from "../lib/format.ts";
import { DASH_RANGES, type DashData, type DashNewNodes, type DashScope } from "../meshcore/dashboard.ts";
import { McDashChart } from "./McDashChart.tsx";
import { NetworkTag } from "./NetworkTag.tsx";
import { RepeaterState, fmtPct, fmtUptime } from "./RepeaterState.tsx";

const POLL_MS = 30_000;
const STALE_MS = 120_000;
// Checked for color-blind separation and contrast on the panel background, in this order. Radios past
// the sixth stay in the tables but are not charted: more lines than that cannot be told apart.
const COLORS = ["#c9861a", "#1f9c9c", "#d8653a", "#9a6fd8", "#4f9e4a", "#cf5c9a"];
const EVENT: Record<string, { label: string; tone: string }> = {
  down: { label: "Stopped answering", tone: "text-accent-strong" }, up: { label: "Back", tone: "text-ok" },
  reboot: { label: "Rebooted", tone: "text-gold-ink" }, restart: { label: "OpenHop restarted", tone: "text-gold-ink" },
  auth: { label: "Token refused", tone: "text-gold-ink" },
};

const whole = (v: number | null) => (v === null ? "-" : fmtNum(Math.round(v)));
const pct = (v: number | null) => (v === null ? "-" : `${Math.round(v)}%`);
const relays = (h: number | null) => (h === null ? "" : h === 0 ? "direct" : h === 1 ? "1 relay" : `${h} relays`);

function Tile({ label, value, sub, bad = false }: { label: string; value: string; sub: string; bad?: boolean }) {
  return (
    <div className="hw-dash-panel">
      <div className="truncate text-sm text-ink-mute">{label}</div>
      <div className={cn("text-3xl font-semibold leading-tight tabular-nums", bad ? "text-accent-strong" : "text-ink")}>{value}</div>
      <div className="truncate text-xs text-ink-faint">{sub}</div>
    </div>
  );
}

/** A list that shows as many whole rows as fit: see .hw-dash-list. */
function List({ title, note, empty, children }: { title: string; note?: string; empty: string; children: ReactNode[] }) {
  return (
    <section className="hw-dash-panel flex min-h-0 min-w-0 flex-col">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 className="hw-dash-title">{title}</h2>
        {note && <span className="truncate text-xs text-ink-faint">{note}</span>}
      </div>
      <div className="hw-dash-list">{children.length > 0 ? children : <div className="text-sm text-ink-faint">{empty}</div>}</div>
    </section>
  );
}

function Row({ main, sub, right, title }: { main: ReactNode; sub: ReactNode; right: string; title?: string }) {
  return (
    <div className="hw-dash-row" title={title}>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-ink">{main}</div>
        <div className="truncate text-xs text-ink-faint">{sub}</div>
      </div>
      <div className="flex-none text-sm tabular-nums text-ink-mute">{right}</div>
    </div>
  );
}

const newRows = (l: DashNewNodes, withRole: boolean) => l.rows.map((x) => (
  <Row key={x.pubkey} title={x.pubkey} main={x.name ?? x.pubkey.slice(0, 8)} right={fmtAge(x.first)}
    sub={[withRole ? x.role : "", x.where, relays(x.hops)].filter(Boolean).join(" · ")} />
));

export function McDashboard({ initial, zone, tempUnit, embed }: { initial: DashData; zone: string; tempUnit: TempUnit; embed: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [d, setD] = useState(initial);
  const [hours, setHours] = useState(initial.hours);
  const [scope, setScope] = useState<DashScope>(initial.scope);
  const [full, setFull] = useState(false);
  const [now, setNow] = useState<number | null>(null); // null until mounted, so server and browser agree
  const [gotAt, setGotAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = useRef(true);
  const tv = full || embed;

  // Polls instead of refreshing the page: a wall screen runs for weeks, and has to keep its last
  // numbers and recover by itself when the server restarts.
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch(`/api/v1/mc/dashboard?hours=${hours}&scope=${scope}`, { cache: "no-store", signal: AbortSignal.timeout(25_000) });
        if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "sign in again" : `server answered ${r.status}`);
        const next = await r.json() as DashData;
        if (stop) return;
        // A new version may send different data. Reload into it, except while full screen, which a
        // reload would end.
        if (next.build !== initial.build && !document.fullscreenElement) { window.location.reload(); return; }
        setD(next); setGotAt(Date.now()); setError(null);
      } catch (e) {
        if (!stop) setError((e as Error).name === "Error" ? (e as Error).message : "no answer from the server");
      }
    };
    if (first.current) { first.current = false; setGotAt(Date.now()); } else void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => { stop = true; clearInterval(timer); };
  }, [hours, scope, initial.build]);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const change = () => setFull(document.fullscreenElement === root.current && root.current !== null);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);

  // On a TV everything scales with the screen (globals.css), and the screen is kept awake.
  useEffect(() => {
    if (!tv) return;
    document.documentElement.setAttribute("data-dash-tv", "1");
    let lock: { release(): Promise<void> } | null = null;
    let gone = false;
    const wake = async () => {
      if (document.visibilityState !== "visible") return;
      try { const l = await navigator.wakeLock?.request("screen"); if (gone) void l?.release(); else lock = l ?? null; } catch { /* not supported or refused */ }
    };
    void wake();
    document.addEventListener("visibilitychange", wake); // the browser drops the lock when hidden
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", wake);
      document.documentElement.removeAttribute("data-dash-tv");
      void lock?.release().catch(() => { /* already released */ });
    };
  }, [tv]);

  const pick = useCallback((h: number, s: DashScope) => {
    setHours(h); setScope(s);
    const u = new URL(window.location.href);
    u.searchParams.set("hours", String(h)); u.searchParams.set("scope", s);
    window.history.replaceState(null, "", u);
  }, []);

  const colors = useMemo(() => new Map(d.entities.slice(0, COLORS.length).map((e, i) => [e.key, COLORS[i]!])), [d.entities]);
  const charts = useMemo(() => {
    const keep = (s: DashData["charts"]["heard"]) => s.filter((x) => colors.has(x.key));
    return {
      heard: keep(d.charts.heard), repeated: keep(d.charts.repeated), noise: keep(d.charts.noise), bad: keep(d.charts.bad), tx: keep(d.charts.tx), rx: keep(d.charts.rx),
      temp: keep(d.charts.temp).map((s) => ({ ...s, v: s.v.map((v) => (v === null ? null : convertTemp(v, tempUnit))) })),
    };
  }, [d.charts, colors, tempUnit]);

  const range = DASH_RANGES.find((r) => r.hours === d.hours)!.label;
  const answering = d.repeaters.filter((r) => r.state === "up").length;
  const stale = error !== null || (now !== null && gotAt !== null && now - gotAt > STALE_MS);
  const typeTotal = d.types.reduce((a, x) => a + x.n, 0);
  const ours = d.scope === "ours";
  const unit = tempUnitLabel(tempUnit);
  const temp = (c: number | null) => (c === null ? "-" : `${Math.round(convertTemp(c, tempUnit))} ${unit}`);
  const tab = (on: boolean) => cn("cursor-pointer rounded-md px-2.5 py-1 text-xs", on ? "bg-raised text-ink" : "text-ink-mute hover:bg-raised hover:text-ink");
  const newNote = (l: DashNewNodes) => `${fmtNum(l.total)} in ${range}`;

  return (
    <div ref={root} className="hw-dash">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="eyebrow text-base!"><span className="eyebrow-bar" />MeshCore dashboard<NetworkTag network="meshcore" /></h1>
        <div className="flex flex-wrap items-center gap-3">
          {!tv && (
            <>
              <div className="flex gap-1">{DASH_RANGES.map((r) => <button key={r.hours} className={tab(hours === r.hours)} aria-pressed={hours === r.hours} onClick={() => pick(r.hours, scope)}>{r.label}</button>)}</div>
              <div className="flex gap-1">
                {([["ours", "New to our stations"], ["all", "New on all networks"]] as const).map(([s, l]) => <button key={s} className={tab(scope === s)} aria-pressed={scope === s} onClick={() => pick(hours, s)}>{l}</button>)}
              </div>
              <button className="btn btn-primary h-8 px-3 text-xs" onClick={() => { void root.current?.requestFullscreen?.().catch(() => { /* refused */ }); }}>Full screen</button>
            </>
          )}
          {tv && <span className="text-sm text-ink-mute">Last {range}</span>}
          {stale && gotAt !== null && now !== null && (
            <span className="text-sm font-semibold text-accent-strong" role="status">No update for {now - gotAt < 60_000 ? `${Math.max(0, Math.round((now - gotAt) / 1000))}s` : fmtUptime((now - gotAt) / 1000)}{error ? `: ${error}` : ""}</span>
          )}
          <span className="text-xl font-semibold tabular-nums text-ink">{now === null ? "" : new Date(now).toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" })}</span>
        </div>
      </div>
      {!d.saving && <p className="text-sm text-gold-ink">Saving packets from MQTT is turned off, so packet counts do not move.</p>}

      <div className="hw-dash-tiles">
        <Tile label="Repeaters answering" value={`${answering} of ${d.repeaters.length}`} bad={answering < d.repeaters.length} sub={answering < d.repeaters.length ? "check the table below" : "all up"} />
        <Tile label="Packets heard" value={fmtNum(d.totals.packets)} sub={`last ${range}`} />
        <Tile label="Copies heard" value={fmtNum(d.totals.copies)} sub="counting every route" />
        <Tile label="Nodes heard" value={fmtNum(d.totals.nodes_heard)} sub="adverts at our stations" />
        <Tile label="New repeaters" value={fmtNum(d.new_repeaters.total)} sub={ours ? "new to our stations" : "on all networks"} />
        <Tile label="New nodes" value={fmtNum(d.new_nodes.total)} sub={ours ? "new to our stations" : "on all networks"} />
        <Tile label="Known repeaters" value={fmtNum(d.totals.known_repeaters)} sub="active, all networks" />
        <Tile label="Known nodes" value={fmtNum(d.totals.known_nodes)} sub="active, all networks" />
      </div>

      <div className="hw-dash-charts">
        <McDashChart title="Copies heard per hour" t={d.t} series={charts.heard} colors={colors} zone={zone} fmt={whole} fromZero />
        <McDashChart title="Packets repeated per hour" t={d.t} series={charts.repeated} colors={colors} zone={zone} fmt={whole} fromZero />
        <McDashChart title="Noise floor (dBm, lower is better)" t={d.t} series={charts.noise} colors={colors} zone={zone} fmt={(v) => v.toFixed(0)} />
        <section className="hw-dash-panel flex min-h-0 min-w-0 flex-col">
          <h2 className="hw-dash-title mb-1">Packet types</h2>
          <div className="hw-dash-list">
            {d.types.length === 0 && <div className="text-sm text-ink-faint">Nothing recorded in this range.</div>}
            {d.types.map((x) => (
              <div key={x.name} className="hw-dash-bar">
                <span className="w-32 flex-none truncate text-ink-mute">{x.name}</span>
                <span className="h-2 min-w-0 flex-1"><span className="block h-full rounded-r bg-[#1f9c9c]" style={{ width: `${(x.n / d.types[0]!.n) * 100}%` }} /></span>
                <span className="w-20 flex-none text-right tabular-nums text-ink">{fmtNum(x.n)} <span className="text-ink-faint">{Math.round((x.n / typeTotal) * 100)}%</span></span>
              </div>
            ))}
          </div>
        </section>
        <McDashChart title="Time sending (%)" t={d.t} series={charts.tx} colors={colors} zone={zone} fmt={fmtPct} fromZero />
        <McDashChart title="Time receiving (%)" t={d.t} series={charts.rx} colors={colors} zone={zone} fmt={fmtPct} fromZero />
        <McDashChart title="Damaged packets per hour" t={d.t} series={charts.bad} colors={colors} zone={zone} fmt={whole} fromZero />
        <McDashChart title={`Computer temperature (${unit})`} t={d.t} series={charts.temp} colors={colors} zone={zone} fmt={(v) => v.toFixed(0)} />
      </div>

      <section className="hw-dash-panel overflow-x-auto">
        <h2 className="hw-dash-title mb-1">Attached repeaters <span className="font-normal normal-case tracking-normal text-ink-faint">counts and air time over the last {range}</span></h2>
        {d.repeaters.length === 0 ? <p className="text-sm text-ink-faint">None attached yet. An admin adds them in Settings, MeshCore row.</p> : (
          <table className="data hw-dash-table">
            <thead><tr><th>Name</th><th>State</th><th>Uptime</th><th>Noise floor</th><th>Heard</th><th>Repeated</th><th>Dropped</th><th>Damaged</th><th>Sending</th><th>Receiving</th><th>Neighbors</th><th>CPU</th><th>Memory</th><th>Disk</th><th>Temp</th></tr></thead>
            <tbody>
              {d.repeaters.map((r) => (
                <tr key={r.id}>
                  <td className="font-semibold"><a href={`/meshcore/repeaters/${r.id}`} className="inline-flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: colors.get(r.key) ?? "transparent" }} />{r.name}</a></td>
                  <td className="whitespace-nowrap"><RepeaterState state={r.state} />{r.state !== "up" && r.last_ok_at && <span className="ml-2 text-ink-mute">last answered {fmtAge(r.last_ok_at)} ago</span>}</td>
                  <td>{fmtUptime(r.uptime_s)}</td><td>{r.noise === null ? "-" : `${r.noise.toFixed(0)} dBm`}</td>
                  <td>{whole(r.heard)}</td><td>{whole(r.repeated)}</td><td>{whole(r.dropped)}</td><td>{whole(r.bad)}</td>
                  <td>{fmtPct(r.tx)}</td><td>{fmtPct(r.rx)}</td><td>{r.neighbors}</td>
                  <td>{pct(r.cpu)}</td><td>{pct(r.mem)}</td><td>{pct(r.disk)}</td><td>{temp(r.temp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="hw-dash-lists">
        <List title="New repeaters" note={newNote(d.new_repeaters)} empty="None in this range.">{newRows(d.new_repeaters, false)}</List>
        <List title="New nodes" note={newNote(d.new_nodes)} empty="None in this range.">{newRows(d.new_nodes, true)}</List>
        <List title="Latest packets" empty="Nothing heard yet.">
          {d.receptions.map((r) => (
            <Row key={r.id} right={fmtAge(r.at)} main={<>{r.type}{r.from && <span className="text-ink-mute"> from {r.from}</span>}</>}
              sub={[r.station, fmtSnr(r.snr), r.via ? `via ${r.via}` : relays(r.hops)].filter(Boolean).join(" · ")} />
          ))}
        </List>
        <List title="Stations on MQTT" note="last packet" empty="No station has reported yet.">
          {d.stations.map((s) => (
            <Row key={s.key} title={s.key} right={s.last_heard_at ? fmtAge(s.last_heard_at) : "-"}
              main={<span className="inline-flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: colors.get(s.key) ?? "transparent" }} />{s.name}</span>}
              sub={[`${fmtNum(s.copies)} heard, ${fmtNum(s.direct)} direct`, s.battery_mv === null ? "" : `${(s.battery_mv / 1000).toFixed(2)} V`, s.noise === null ? "" : `${s.noise.toFixed(0)} dBm`,
                s.uptime_s === null ? "" : `up ${fmtUptime(s.uptime_s)}`, s.reported_at ? `status ${fmtAge(s.reported_at)} ago` : "", s.model ?? ""].filter(Boolean).join(" · ")} />
          ))}
        </List>
        <List title="Repeater events" empty="Nothing went wrong in this range.">
          {d.events.map((e) => (
            <Row key={e.id} right={fmtAge(e.at)} main={<>{e.repeater} <span className={EVENT[e.kind]?.tone}>{EVENT[e.kind]?.label ?? e.kind}</span></>} sub={e.detail} />
          ))}
        </List>
      </div>
    </div>
  );
}
