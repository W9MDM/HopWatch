import type { HopWatchConfig } from "../config/schema.ts";

export interface RepeaterSettings { poll_seconds: number; down_after: number; alerts: boolean; history_days: number }

const clamp = (v: unknown, dflt: number, min: number, max: number): number => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : dflt;
};

/** meshcore.repeaters with every number forced into range. Overrides are merged over the schema
 * defaults without being re-validated, so both the reader and the admin route go through here. */
export function repeaterSettings(v: Partial<Record<keyof RepeaterSettings, unknown>> | null | undefined): RepeaterSettings {
  return {
    poll_seconds: clamp(v?.poll_seconds, 60, 30, 3600),
    down_after: clamp(v?.down_after, 3, 1, 60),
    alerts: v?.alerts !== false,
    history_days: clamp(v?.history_days, 90, 1, 1095),
  };
}

export const repeaterSettingsOf = (cfg: HopWatchConfig): RepeaterSettings => repeaterSettings(cfg.meshcore.repeaters);
