// Validation for the admin hardware-model override (migration 0068). Pure, so it is unit tested
// and shared by the API route and the node-page form.

// Meshtastic model names are enum identifiers (STATION_G3, HELTEC_V3, T_DECK). Accept any value of
// that shape, not only names the bundled enum knows, so a model newer than our protobufs can still
// be set. Input is trimmed and upper-cased; spaces and dashes become underscores.
export function normalizeModel(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const v = input.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!/^[A-Z0-9][A-Z0-9_]{0,63}$/.test(v)) return null;
  return v;
}
