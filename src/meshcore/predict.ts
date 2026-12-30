// What a MeshCore link should look like from terrain alone. Pure.
//
// Path loss is free space plus ITU-R P.526 section 4.5.1 (Bullington) diffraction over the ground
// profile, on a 4/3-radius Earth. The Earth's curve matters: it raises the middle of a 60 km path by
// about 50 m. Buildings, trees and weather are not modelled. Beyond the horizon a real signal can beat
// this by a lot, because tropospheric scatter and ducting carry it where diffraction would not.

import { earthBulgeM } from "../lib/geo.ts";

export interface PredictSettings { tx_power_dbm: number; antenna_gain_dbi: number; antenna_height_m: number; noise_floor_dbm: number; freq_mhz: number }

const clamp = (v: unknown, d: number, lo: number, hi: number): number => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
/** Overrides are merged over the schema without re-validation, so readers go through here. */
export function predictSettings(v: Partial<Record<keyof PredictSettings, unknown>> | null | undefined): PredictSettings {
  return {
    tx_power_dbm: clamp(v?.tx_power_dbm, 22, 0, 37), antenna_gain_dbi: clamp(v?.antenna_gain_dbi, 3, -10, 20),
    antenna_height_m: clamp(v?.antenna_height_m, 10, 1, 500), noise_floor_dbm: clamp(v?.noise_floor_dbm, -117, -130, -60),
    freq_mhz: clamp(v?.freq_mhz, 910.525, 100, 3000),
  };
}

function knifeEdgeDb(v: number): number {
  return v <= -0.78 ? 0 : 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1);
}

/** Diffraction loss (dB) over an evenly spaced ground profile, ends included. */
export function diffractionDb(ground: number[], distanceKm: number, heightA: number, heightB: number, freqMhz: number): { loss: number; line_of_sight: boolean } {
  const n = ground.length - 1, d = distanceKm;
  if (n < 2 || d <= 0) return { loss: 0, line_of_sight: true };
  const lambda = 299.792458 / freqMhz;
  const ha = ground[0]! + heightA, hb = ground[n]! + heightB;
  let sA = -Infinity, sB = -Infinity, vMax = -Infinity;
  for (let i = 1; i < n; i++) {
    const di = (d * i) / n, g = ground[i]! + earthBulgeM(di, d - di);
    sA = Math.max(sA, (g - ha) / di);
    sB = Math.max(sB, (g - hb) / (d - di));
    vMax = Math.max(vMax, (g - (ha * (d - di) + hb * di) / d) * Math.sqrt((0.002 * d) / (lambda * di * (d - di))));
  }
  // A path that only just grazes counts as clear: the two horizon lines are then one line and never cross.
  const los = sA <= (hb - ha) / d + 1e-9;
  let v = vMax;
  if (!los) {
    const db = (hb - ha + sB * d) / (sA + sB); // where the two horizon lines cross
    v = (ha + sA * db - (ha * (d - db) + hb * db) / d) * Math.sqrt((0.002 * d) / (lambda * db * (d - db)));
  }
  const luc = knifeEdgeDb(v);
  return { loss: luc + (1 - Math.exp(-luc / 6)) * (10 + 0.02 * d), line_of_sight: los };
}

export interface Prediction { distance_km: number; line_of_sight: boolean; blocked_db: number; rssi: number; snr: number }

export function predict(ground: number[], distanceKm: number, s: PredictSettings): Prediction {
  const { loss, line_of_sight } = diffractionDb(ground, distanceKm, s.antenna_height_m, s.antenna_height_m, s.freq_mhz);
  const free = 32.44 + 20 * Math.log10(Math.max(0.01, distanceKm)) + 20 * Math.log10(s.freq_mhz);
  const rssi = s.tx_power_dbm + 2 * s.antenna_gain_dbi - free - loss;
  return { distance_km: distanceKm, line_of_sight, blocked_db: loss, rssi, snr: rssi - s.noise_floor_dbm };
}

export type Verdict = "as_expected" | "better" | "worse";
/** LoRa chips stop reporting higher SNR at about this, so a strong link cannot measure any better. */
export const SNR_CEILING_DB = 12;
/** The other end's power and antenna are guesses, so only a wide gap means something. */
export const VERDICT_DB = 10;

export function compare(measured: number, predicted: number): { verdict: Verdict; diff_db: number } {
  const diff = Math.min(measured, SNR_CEILING_DB) - Math.min(predicted, SNR_CEILING_DB);
  return { verdict: diff > VERDICT_DB ? "better" : diff < -VERDICT_DB ? "worse" : "as_expected", diff_db: diff };
}
