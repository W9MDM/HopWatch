import { createHash } from "node:crypto";
import { query } from "./client.ts";
import { haversineKm, isPlausibleLatLon } from "../lib/geo.ts";
import { compare, predict, predictSettings, type Prediction, type PredictSettings, type Verdict } from "../meshcore/predict.ts";
import type { McLink } from "../meshcore/links.ts";
import type { HopWatchConfig } from "../config/schema.ts";

export interface LinkPath { station: string; radio: string; a: { lat: number; lon: number }; b: { lat: number; lon: number }; key: string; distance_km: number }

/** Links whose two ends both share a position, using the most recently heard one for each. */
export async function linkPaths(links: McLink[]): Promise<LinkPath[]> {
  const pairs = links.filter((l) => l.known && l.from.length === 64);
  const keys = [...new Set(pairs.flatMap((l) => [l.station, l.from]))];
  if (keys.length === 0) return [];
  const rows = await query<{ pubkey: string; lat: number; lon: number }>(
    `SELECT pubkey, lat, lon FROM mc_node WHERE lat IS NOT NULL AND lon IS NOT NULL AND pubkey IN (${keys.map(() => "?").join(",")}) ORDER BY last_heard`, keys);
  const pos = new Map<string, { lat: number; lon: number }>();
  for (const r of rows) if (isPlausibleLatLon(Number(r.lat), Number(r.lon))) pos.set(r.pubkey.toLowerCase(), { lat: Number(r.lat), lon: Number(r.lon) });
  return pairs.flatMap((l) => {
    const a = pos.get(l.station), b = pos.get(l.from);
    if (!a || !b) return [];
    const key = createHash("sha256").update([a.lat, a.lon, b.lat, b.lon].map((x) => x.toFixed(4)).join()).digest("hex").slice(0, 16);
    return [{ station: l.station, radio: l.from, a, b, key, distance_km: haversineKm(a, b) }];
  });
}

export interface LinkPrediction extends Prediction { verdict: Verdict | null; diff_db: number | null }

/** Predictions for links that have a ground profile, keyed `station radio`. */
export async function linkPredictions(links: McLink[], cfg: HopWatchConfig): Promise<Map<string, LinkPrediction>> {
  const s: PredictSettings = predictSettings(cfg.meshcore.predict);
  const rows = await query<{ station: string; radio: string; distance_km: number; ground_m: string }>(`SELECT station, radio, distance_km, ground_m FROM mc_link_profile`);
  const byKey = new Map(rows.map((r) => [`${r.station} ${r.radio}`, r]));
  const out = new Map<string, LinkPrediction>();
  for (const l of links) {
    const r = byKey.get(`${l.station} ${l.from}`);
    if (!r) continue;
    let ground: unknown;
    try { ground = JSON.parse(r.ground_m); } catch { continue; }
    if (!Array.isArray(ground) || !ground.every((g) => typeof g === "number")) continue;
    const p = predict(ground, Number(r.distance_km), s);
    const c = l.snr === null ? null : compare(l.snr, p.snr);
    out.set(`${l.station} ${l.from}`, { ...p, verdict: c?.verdict ?? null, diff_db: c?.diff_db ?? null });
  }
  return out;
}
