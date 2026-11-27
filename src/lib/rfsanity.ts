// Plausibility bounds for gateway-reported RF metadata. A malformed or corrupted uplink can carry
// a garbage float (one Chicago gateway sent rx_snr = 1.5e26), and a single such value used to
// wedge the hourly rollup forever (DECIMAL(6,2) cast overflow, retried every minute). Anything
// outside these bounds is treated as "not reported" rather than stored.
//
// LoRa demodulates down to about -20 dB SNR (SF12) and rarely reports above +15 dB; RSSI on a
// real reception is negative, roughly -30 to -140 dBm. The bounds are deliberately loose so no
// genuine reading is ever dropped.
export const SNR_MIN = -64;
export const SNR_MAX = 64;
export const RSSI_MIN = -200;
export const RSSI_MAX = 20;

export function plausibleSnr(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return v >= SNR_MIN && v <= SNR_MAX ? v : null;
}

export function plausibleRssi(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return v >= RSSI_MIN && v <= RSSI_MAX ? v : null;
}
