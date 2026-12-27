import { test } from "node:test";
import assert from "node:assert/strict";
import { configSchema } from "../src/config/schema.ts";
import { basemapStyle, hasDarkProvider } from "../src/lib/basemap.ts";

// The dark basemap is an optional, pasteable URL. Blank, the default, darkens the light tiles in the
// browser. The old default was CARTO without a key, which now paints "API KEY REQUIRED" on every tile.
const KEYLESS_CARTO = "https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png";

// Minimal object that satisfies the required parts of the schema; the map settings under test all
// have defaults, so nothing here touches them.
const MINIMAL = { version: 1, ingest: { brokers: [{ id: "b", host: "h", topics: ["msh/#"] }] } } as const;

function parseWith(server?: Record<string, unknown>) {
  return configSchema.parse(server ? { ...MINIMAL, server } : MINIMAL);
}

function ui() {
  const cfg = parseWith();
  return { cfg, dark: cfg.server.ui.tile_provider_dark, light: cfg.server.ui.tile_provider };
}

test("a fresh install has no dark provider, so no map needs an API key", () => {
  const { dark, light } = ui();
  assert.equal(dark.url_template, "");
  assert.ok(!hasDarkProvider(dark.url_template));
  assert.equal(light.url_template, "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
});

test("light and dark are independent providers", () => {
  const { light, dark } = ui();
  assert.equal(light.url_template, "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
  assert.notEqual(light.url_template, dark.url_template);
});

test("a pasted CARTO-keyed dark URL round-trips through the schema", () => {
  const keyed = "https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png?key=abc123";
  const cfg = parseWith({ ui: { tile_provider_dark: { url_template: keyed, attribution: "© CARTO" } } });
  assert.equal(cfg.server.ui.tile_provider_dark.url_template, keyed, "the ?key=... query string is preserved");
});

test("a dark URL missing the {z}/{x}/{y} placeholders is rejected", () => {
  assert.throws(
    () => parseWith({ ui: { tile_provider_dark: { url_template: "https://example.com/tiles.png" } } }),
    /z.*x.*y|placeholder/i,
  );
});

test("a keyless CARTO URL left over from the old default counts as no provider", () => {
  assert.ok(!hasDarkProvider(KEYLESS_CARTO));
  assert.ok(!hasDarkProvider("https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png"));
  assert.ok(!hasDarkProvider(`${KEYLESS_CARTO}?key=`));
  assert.ok(!hasDarkProvider(undefined));
  assert.ok(hasDarkProvider(`${KEYLESS_CARTO}?key=abc123`));
  assert.ok(hasDarkProvider(`${KEYLESS_CARTO}?api_key=abc123`));
  assert.ok(hasDarkProvider("https://tiles.example.com/dark/{z}/{x}/{y}.png"));
});

const LIGHT = { url: "https://tiles.example.com/light/{z}/{x}/{y}.png", attribution: "© Light" };
const parts = (style: ReturnType<typeof basemapStyle>) => {
  const src = style.sources.base as { tiles: string[]; attribution: string };
  return { url: src.tiles[0], attribution: src.attribution, paint: style.layers[0]!.paint as Record<string, number> };
};

test("dark theme without a provider: the light tiles, inverted, with the light attribution", () => {
  const s = parts(basemapStyle({ ...LIGHT, darkUrl: KEYLESS_CARTO, darkAttribution: "© CARTO" }, true));
  assert.equal(s.url, LIGHT.url);
  assert.equal(s.attribution, "© Light");
  assert.ok(s.paint["raster-brightness-min"]! > s.paint["raster-brightness-max"]!);
});

test("dark theme with a provider uses it untouched, and the light theme never changes", () => {
  const tile = { ...LIGHT, darkUrl: `${KEYLESS_CARTO}?key=k`, darkAttribution: "© CARTO" };
  assert.deepEqual(parts(basemapStyle(tile, true)), { url: tile.darkUrl, attribution: "© CARTO", paint: {} });
  assert.deepEqual(parts(basemapStyle(tile, false)), { url: LIGHT.url, attribution: "© Light", paint: {} });
});
