import { earthBulgeM, haversineKm } from "./geo.ts";
import { fetchElevations, normalizeSource, type ElevationSource } from "./elevation.ts";

/**
 * First Fresnel-zone radius in metres at a point along the path.
 *
 * r = 17.32 * sqrt(d1 * d2 / (f * D))   with d1/d2/D in km, f in GHz, r in m.
 *
 * The 17.32 constant is the standard form; its midpoint simplification (d1 = d2 = D/2) is
 * 8.66 * sqrt(D / f), which is where the halved 8.657 constant crept in: it was applied to the
 * GENERAL formula as well, and additionally divided by 2 for the midpoint case. Both produced a
 * zone exactly half its true height, so terrain that genuinely intrudes into the first Fresnel
 * zone was reported as clear and obstruction detection was systematically optimistic.
 */
export function fresnelRadiusM(d1Km: number, d2Km: number, totalKm: number, fGHz: number): number {
  if (totalKm <= 0 || fGHz <= 0) return 0;
  return 17.32 * Math.sqrt(Math.max(0, d1Km * d2Km) / (totalKm * fGHz));
}

/** Widest point of the first Fresnel zone (its midpoint), in metres. */
export function fresnelMaxM(totalKm: number, fGHz: number): number {
  return fresnelRadiusM(totalKm / 2, totalKm / 2, totalKm, fGHz);
}


// On-demand line-of-sight / terrain profile between two points (Malla-style), computed live
// rather than from stored link budgets so any node pair can be checked. Samples an open
// elevation dataset along the great circle, draws the antenna-to-antenna LOS line and the
// bottom of the first Fresnel zone, and reports the worst clearance (negative = obstructed).

/** `ground_m` is the real elevation. `curve_m` is what the Earth's curve adds to it: draw and compare the
 * two together against `los_m`. */
export interface LosSample { d_km: number; ground_m: number; curve_m: number; los_m: number; fresnel_bottom_m: number }
export interface LosResult {
  distance_km: number;
  fspl_db: number;          // free-space path loss at this distance/frequency
  fresnel_max_m: number;    // first Fresnel radius at midpoint
  has_terrain: boolean;     // whether an elevation profile was obtained
  clearance_m: number | null; // worst Fresnel-bottom-minus-ground along the path (null if no terrain)
  obstructed: boolean;      // terrain rises into the first Fresnel zone
  a_ground_m: number | null;
  b_ground_m: number | null;
  samples: LosSample[];
}

/**
 * Clearance along an evenly spaced elevation profile (ends included): the least room between the bottom
 * of the first Fresnel zone and the ground, with the Earth's curve added to the ground. Negative means
 * blocked. Shared by every terrain check, so none of them can forget the curve again.
 */
export function profileClearance(elev: number[], distanceKm: number, antennaA: number, antennaB: number, fGHz: number): { samples: LosSample[]; clearance_m: number | null } {
  const N = elev.length - 1;
  const g0 = elev[0]! + antennaA, gN = elev[N]! + antennaB;
  const samples: LosSample[] = [];
  let clearance = Infinity;
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const dKm = distanceKm * f;
    const los = g0 + (gN - g0) * f;
    const bottom = los - fresnelRadiusM(dKm, distanceKm - dKm, distanceKm, fGHz);
    const curve = earthBulgeM(dKm, distanceKm - dKm);
    samples.push({ d_km: dKm, ground_m: elev[i]!, curve_m: curve, los_m: los, fresnel_bottom_m: bottom });
    if (i > 0 && i < N) clearance = Math.min(clearance, bottom - (elev[i]! + curve));
  }
  return { samples, clearance_m: Number.isFinite(clearance) ? clearance : null };
}

interface Endpoint { lat: number; lon: number; antennaM: number }

export async function computeLos(
  a: Endpoint,
  b: Endpoint,
  opts: { freqMhz?: number; source?: ElevationSource; elevationUrl?: string; samples?: number } = {},
): Promise<LosResult> {
  const freqMhz = opts.freqMhz && opts.freqMhz > 0 ? opts.freqMhz : 915;
  const fGHz = freqMhz / 1000;
  const distanceKm = haversineKm({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon });
  const d = Math.max(distanceKm, 0.001);
  const fspl = 32.44 + 20 * Math.log10(d) + 20 * Math.log10(freqMhz);
  const fresnelMax = fresnelMaxM(d, fGHz);

  const base: LosResult = {
    distance_km: distanceKm, fspl_db: fspl, fresnel_max_m: fresnelMax,
    has_terrain: false, clearance_m: null, obstructed: false, a_ground_m: null, b_ground_m: null, samples: [],
  };

  // Sample the ground profile from the elevation source (USGS 3DEP by default), cached by
  // elevation.ts. If any point is unknown the profile is incomplete, so fall back to the
  // free-space base rather than report a misleading clearance.
  const N = Math.min(64, Math.max(8, opts.samples ?? 40));
  const points = Array.from({ length: N + 1 }, (_, i) => {
    const f = i / N;
    return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
  });
  const elevRaw = await fetchElevations(points, { source: normalizeSource(opts.source), url: opts.elevationUrl });
  if (elevRaw.length !== N + 1 || elevRaw.some((e) => e == null)) return base;
  const elev = elevRaw as number[];

  const { samples, clearance_m: clear } = profileClearance(elev, d, a.antennaM, b.antennaM, fGHz);
  return { ...base, has_terrain: true, clearance_m: clear, obstructed: clear !== null && clear < 0, a_ground_m: elev[0]!, b_ground_m: elev[N]!, samples };
}
