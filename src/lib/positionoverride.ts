// Validation for admin-pinned node positions (see db/migrations/0067). Pure, so it is unit
// tested and shared by the API route and the node-page form.

export interface PinInput { latitude: number; longitude: number; altitude_m: number | null; note: string | null }

// Accept the forms an admin actually pastes: "41.5698, -87.4033" (Google Maps copy),
// "41.5698 -87.4033", or separate numbers. Returns null when it is not exactly two numbers.
export function parseLatLon(text: string): { latitude: number; longitude: number } | null {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const [lat, lon] = parts.map(Number) as [number, number];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { latitude: lat, longitude: lon };
}

// Validate a pin request body. Rejects out-of-range coordinates and the 0,0 "no fix" sentinel
// Meshtastic radios send, which would otherwise pin a node into the Gulf of Guinea.
export function validatePin(body: unknown): { ok: true; pin: PinInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const lat = typeof b.latitude === "string" ? Number(b.latitude) : b.latitude;
  const lon = typeof b.longitude === "string" ? Number(b.longitude) : b.longitude;
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ok: false, error: "latitude and longitude must be numbers" };
  }
  if (lat < -90 || lat > 90) return { ok: false, error: "latitude must be between -90 and 90" };
  if (lon < -180 || lon > 180) return { ok: false, error: "longitude must be between -180 and 180" };
  if (lat === 0 && lon === 0) return { ok: false, error: "0, 0 is the radio 'no fix' value, not a location" };
  let alt: number | null = null;
  if (b.altitude_m !== undefined && b.altitude_m !== null && b.altitude_m !== "") {
    const a = typeof b.altitude_m === "string" ? Number(b.altitude_m) : b.altitude_m;
    if (typeof a !== "number" || !Number.isFinite(a) || a < -500 || a > 10000) {
      return { ok: false, error: "altitude must be a number of metres between -500 and 10000" };
    }
    alt = a;
  }
  const noteRaw = typeof b.note === "string" ? b.note.trim() : "";
  return { ok: true, pin: { latitude: lat, longitude: lon, altitude_m: alt, note: noteRaw ? noteRaw.slice(0, 200) : null } };
}
