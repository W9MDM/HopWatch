// Decides, from one poll to the next, whether an attached repeater is up and what just happened to it.
// Pure so the rules can be tested without a repeater or a database.
import type { OpenHopErrorKind, OpenHopSnapshot } from "./openhop.ts";

export type RepeaterState = "unknown" | "up" | "down" | "auth";
export type RepeaterEventKind = "down" | "up" | "reboot" | "restart" | "auth";

export interface RepeaterEvent { kind: RepeaterEventKind; detail: string }

export interface PrevStatus {
  state: RepeaterState;
  stateSinceMs: number;
  lastOkMs: number | null;
  failCount: number;
  snapshot: OpenHopSnapshot | null;
}

export type PollOutcome =
  | { ok: true; snapshot: OpenHopSnapshot }
  | { ok: false; kind: OpenHopErrorKind; message: string };

export interface NextStatus {
  state: RepeaterState;
  stateSinceMs: number;
  lastOkMs: number | null;
  failCount: number;
  error: string | null;
  events: RepeaterEvent[];
}

/** Slack when comparing uptimes across two clocks. A real restart loses far more than this, unless the
 * thing had only just started, in which case one more restart is not news. */
const UPTIME_SLACK_S = 120;

/** True when `now` is too small to be the same run that was at `before` `elapsedS` seconds ago. This
 * still works after an outage longer than the previous uptime, which `now < before` would miss. */
export function restarted(before: number | null, now: number | null, elapsedS: number): boolean {
  if (before === null || now === null) return false;
  return now < before + elapsedS - UPTIME_SLACK_S;
}

export function fmtSpan(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "less than a minute";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} hour${h === 1 ? "" : "s"}`;
  return `${Math.round(h / 24)} days`;
}

export function stepRepeater(prev: PrevStatus, out: PollOutcome, nowMs: number, downAfter: number): NextStatus {
  const events: RepeaterEvent[] = [];

  if (out.ok) {
    if (prev.state === "down") events.push({ kind: "up", detail: `Answering again after ${fmtSpan(nowMs - (prev.lastOkMs ?? prev.stateSinceMs))}` });
    if (prev.snapshot && prev.lastOkMs !== null) {
      const elapsed = (nowMs - prev.lastOkMs) / 1000;
      if (restarted(prev.snapshot.system_uptime_s, out.snapshot.system_uptime_s, elapsed)) {
        events.push({ kind: "reboot", detail: `Rebooted ${fmtSpan(out.snapshot.system_uptime_s! * 1000)} ago, after ${fmtSpan(prev.snapshot.system_uptime_s! * 1000)} up` });
      } else if (restarted(prev.snapshot.service_uptime_s, out.snapshot.service_uptime_s, elapsed)) {
        events.push({ kind: "restart", detail: `OpenHop restarted ${fmtSpan(out.snapshot.service_uptime_s * 1000)} ago (the computer did not reboot)` });
      }
    }
    return { state: "up", stateSinceMs: prev.state === "up" ? prev.stateSinceMs : nowMs, lastOkMs: nowMs, failCount: 0, error: null, events };
  }

  if (out.kind === "auth") {
    // It answered, so it is not down, but HopWatch is blind until someone fixes the token.
    if (prev.state !== "auth") events.push({ kind: "auth", detail: "Refused the API token" });
    return { state: "auth", stateSinceMs: prev.state === "auth" ? prev.stateSinceMs : nowMs, lastOkMs: prev.lastOkMs, failCount: 0, error: out.message, events };
  }

  const failCount = prev.failCount + 1;
  const down = prev.state === "down" || failCount >= Math.max(1, downAfter);
  if (down && prev.state !== "down") events.push({ kind: "down", detail: `${failCount} check${failCount === 1 ? "" : "s"} in a row failed: ${out.message}` });
  return {
    state: down ? "down" : prev.state,
    stateSinceMs: down && prev.state !== "down" ? nowMs : prev.stateSinceMs,
    lastOkMs: prev.lastOkMs, failCount, error: out.message, events,
  };
}

/** Change in a counter since the last poll, or null when there is nothing to compare or it restarted. */
export function counterDelta(before: number | null | undefined, now: number | null | undefined): number | null {
  if (before == null || now == null || now < before) return null;
  return now - before;
}

/** The alert for one poll's events, or null when nobody needs to hear about it. A repeater that has
 * never answered is a setup problem, shown in settings, not an outage. */
export function alertText(name: string, events: RepeaterEvent[], everAnswered: boolean): { title: string; body: string } | null {
  if (!everAnswered || events.length === 0) return null;
  const kinds = new Set(events.map((e) => e.kind));
  const title = kinds.has("down") ? `HopWatch can't reach ${name}`
    : kinds.has("auth") ? `${name} needs a new API token`
    : kinds.has("up") ? `${name} is back`
    : kinds.has("reboot") ? `${name} rebooted` : `${name}: OpenHop restarted`;
  const lines = events.map((e) => `${e.detail}.`);
  // The check runs over the network, so silence is not proof the radio is off.
  if (kinds.has("down")) lines.push("It could be off, or the network or VPN to it could be down.");
  return { title, body: lines.join("\n") };
}
