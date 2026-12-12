// LoRa demodulation SNR floor per Meshtastic modem preset. Pure; no I/O.
//
// A LoRa receiver can decode down to a fixed SNR below the in-band noise that depends only on the
// spreading factor (Semtech SX126x/SX127x: SF7 -7.5 dB, 2.5 dB lower per SF step, SF12 -20 dB).
// Bandwidth does not change this floor: a wider channel raises the noise power (and so the RSSI
// needed), but SNR is measured against that same in-band noise. So a link's mean SNR minus this
// floor is its headroom regardless of preset bandwidth.
//
// Spreading factors are the firmware's modemPresetToParams (src/mesh/MeshRadio.h, 2.8):
const PRESET_SF: Record<string, number> = {
  SHORT_TURBO: 7, SHORT_FAST: 7, SHORT_SLOW: 8,
  MEDIUM_FAST: 9, MEDIUM_SLOW: 10, MEDIUM_TURBO: 9,
  LONG_FAST: 11, LONG_TURBO: 11, LONG_MODERATE: 11, LONG_SLOW: 12,
  // Deprecated since 2.6.5 (current firmware treats it as LONG_FAST); older nodes ran it at SF12.
  VERY_LONG_SLOW: 12,
  LITE_FAST: 9, LITE_SLOW: 10,
  NARROW_FAST: 7, NARROW_SLOW: 8,
  TINY_FAST: 7, TINY_SLOW: 8,
};

/** Demod SNR floor (dB) for a spreading factor. */
export function demodFloorForSf(sf: number): number {
  return -7.5 - 2.5 * (sf - 7);
}

/** Demod SNR floor (dB) for a preset enum name; unknown/unset falls back to LONG_FAST (SF11). */
export function demodFloorDb(preset: string | null): number {
  return demodFloorForSf(PRESET_SF[(preset ?? "").toUpperCase()] ?? 11);
}

export const KNOWN_PRESETS = Object.keys(PRESET_SF);
