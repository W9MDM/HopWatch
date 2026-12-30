import type { HopWatchConfig } from "../config/schema.ts";
import { notify } from "./apprise.ts";

/**
 * Where operational alerts go: the admin-only targets (alerts.ops), or the general alert delivery
 * targets when none are set, so a heads-up is not silently lost. Never the message-forwarding targets:
 * those relay mesh text to the community channel.
 */
export function opsTargets(cfg: HopWatchConfig): string[] {
  const o = cfg.alerts.ops;
  const ops = [...o.discord_webhooks, ...o.webhook, ...o.ntfy];
  const d = cfg.alerts.delivery;
  const fallback = [...d.discord.webhooks, ...d.webhook, ...d.ntfy];
  return [...new Set(ops.length > 0 ? ops : fallback)].filter(Boolean);
}

/** Send one operational alert. Returns how many targets it went to (0 when none are configured). */
export async function notifyOps(cfg: HopWatchConfig, msg: { title: string; body: string }): Promise<number> {
  const targets = opsTargets(cfg);
  if (targets.length > 0) await notify(targets, msg);
  return targets.length;
}
