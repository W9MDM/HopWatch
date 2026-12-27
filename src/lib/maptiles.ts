import { effectiveConfig } from "../db/appsettings.ts";

// The basemap URLs the map components need, resolved from settings once per page render.
//
// SERVER ONLY: this reaches effectiveConfig (the DB). The client half, which turns this into a map
// style, is basemap.ts.
//
// Both providers are operator-configurable in /admin/settings. The dark one is optional: left blank,
// the maps darken the light tiles instead (see basemapStyle).

/** Both basemaps for the dark/light toggle, plus attributions. `dark*` feed the dark toggle. */
export interface MapTiles {
  url: string;
  attribution: string;
  darkUrl: string;
  darkAttribution: string;
}

const OSM = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIB = "© OpenStreetMap contributors";

/**
 * Resolve both basemaps from settings. Falls back to OSM, which needs no key, when the config
 * cannot be read, so a map still renders during a settings/DB hiccup.
 */
export async function mapTiles(): Promise<MapTiles> {
  try {
    const ui = (await effectiveConfig()).server.ui;
    return {
      url: ui.tile_provider.url_template,
      attribution: ui.tile_provider.attribution,
      darkUrl: ui.tile_provider_dark.url_template,
      darkAttribution: ui.tile_provider_dark.attribution,
    };
  } catch {
    return { url: OSM, attribution: OSM_ATTRIB, darkUrl: "", darkAttribution: "" };
  }
}
