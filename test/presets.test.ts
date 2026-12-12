import { test } from "node:test";
import assert from "node:assert/strict";
import { modemPresetDisplayName } from "../src/meshtastic/channelname.ts";
import { demodFloorDb, demodFloorForSf, KNOWN_PRESETS } from "../src/lib/demodfloor.ts";

// Byte-exact against firmware 2.8 DisplayFormatters::getModemPresetDisplayName (long form). The
// string is xor-folded into the channel hash, so a wrong name means a wrong channel.
test("2.8 preset display names match the firmware", () => {
  const expected: Record<string, string> = {
    MEDIUM_TURBO: "MediumTurbo", LITE_FAST: "LiteFast", LITE_SLOW: "LiteSlow",
    NARROW_FAST: "NarrowFast", NARROW_SLOW: "NarrowSlow", TINY_FAST: "TinyFast", TINY_SLOW: "TinySlow",
    LONG_TURBO: "LongTurbo", LONG_MODERATE: "LongMod", SHORT_TURBO: "ShortTurbo",
  };
  for (const [preset, name] of Object.entries(expected)) assert.equal(modemPresetDisplayName(preset), name, preset);
});

test("demod floor follows spreading factor only (Semtech: SF7 -7.5 dB ... SF12 -20 dB)", () => {
  assert.equal(demodFloorForSf(7), -7.5);
  assert.equal(demodFloorForSf(12), -20);
  // Same SF, different bandwidth: same SNR floor.
  assert.equal(demodFloorDb("LONG_TURBO"), demodFloorDb("LONG_FAST")); // SF11 @ 500 vs 250 kHz
  assert.equal(demodFloorDb("LONG_MODERATE"), -17.5); // SF11, not SF12
  assert.equal(demodFloorDb("LONG_SLOW"), -20);
  assert.equal(demodFloorDb("TINY_FAST"), -7.5); // SF7 @ 15.6 kHz
  assert.equal(demodFloorDb("TINY_SLOW"), -10); // SF8
  assert.equal(demodFloorDb("MEDIUM_TURBO"), -12.5); // SF9
  assert.equal(demodFloorDb("narrow_slow"), -10); // case-insensitive
  assert.equal(demodFloorDb(null), -17.5); // unset = LONG_FAST
});

test("every preset in the firmware enum has a display name and a floor", () => {
  const enumNames = ["LONG_FAST", "LONG_SLOW", "MEDIUM_SLOW", "MEDIUM_FAST", "SHORT_SLOW", "SHORT_FAST", "LONG_MODERATE",
    "SHORT_TURBO", "LONG_TURBO", "LITE_FAST", "LITE_SLOW", "NARROW_FAST", "NARROW_SLOW", "TINY_FAST", "TINY_SLOW", "MEDIUM_TURBO"];
  for (const p of enumNames) {
    assert.notEqual(modemPresetDisplayName(p), "Invalid", p);
    assert.ok(KNOWN_PRESETS.includes(p), p);
  }
});
