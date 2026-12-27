// The MapLibre base style every map uses, so the dark basemap rule lives in one place.
//
// Client-safe: no DB, no maplibre import beyond types.
import type { StyleSpecification } from "maplibre-gl";

export interface BasemapTile { url: string; attribution: string; darkUrl?: string; darkAttribution?: string }

/**
 * True when the dark provider can draw a dark map by itself. Blank means none is configured. An
 * unkeyed CARTO URL counts as none too: it was the default until CARTO started requiring a key, any
 * install that ever saved its General settings has it stored, and it now answers every tile with
 * "API KEY REQUIRED" across the whole map.
 */
export function hasDarkProvider(url: string | undefined): url is string {
  if (!url) return false;
  return !/^https?:\/\/([a-z0-9{}-]+\.)*basemaps\.cartocdn\.com\//i.test(url) || /[?&](api_?)?key=[^&]/i.test(url);
}

/**
 * Raster base for the light or dark theme. With no dark provider the light tiles are turned dark on
 * the GPU: brightness_min above brightness_max inverts them, and the half-turn of hue keeps water
 * blue and parks green afterwards. No key, no second provider, and the attribution stays right.
 */
export function basemapStyle(tile: BasemapTile, dark: boolean): StyleSpecification {
  const own = dark && hasDarkProvider(tile.darkUrl);
  const url = own ? tile.darkUrl! : tile.url;
  const attribution = (own ? tile.darkAttribution : undefined) || tile.attribution || "";
  return {
    version: 8,
    sources: { base: { type: "raster", tiles: [url], tileSize: 256, attribution } },
    layers: [{
      id: "base", type: "raster", source: "base",
      paint: dark && !own
        ? { "raster-hue-rotate": 180, "raster-saturation": -0.6, "raster-contrast": -0.1, "raster-brightness-min": 0.8, "raster-brightness-max": 0.05 }
        : {},
    }],
  };
}
