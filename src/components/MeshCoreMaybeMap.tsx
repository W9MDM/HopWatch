"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { DARK_TILES, DARK_ATTRIB } from "../lib/mapicons.ts";
import { circlePolygon } from "../lib/geo.ts";
import { coverageRadiusKm, type CoverageParams } from "../lib/coverage.ts";
import { cn } from "../lib/cn.ts";
import type { MeshCoreSite } from "../lib/meshcore-sites.ts";

// Candidate-site marker color. Deliberately indigo, not the gold/amber HopWatch uses for
// Meshtastic coverage, so a glance tells you this is the MeshCore "maybe" layer.
const MARKER = "#7c6cf0";
const LINK_GREEN = "#3f9e63"; // Fresnel-clear tower-to-tower link
const LINK_RED = "#d92b2b";   // terrain rises into the first Fresnel zone
const LINK_GRAY = "#8a8a84";  // no elevation profile (unknown)
const FT_TO_M = 0.3048;
const DEFAULT_HEIGHT_FT = 200;
const EMPTY_FC = { type: "FeatureCollection" as const, features: [] };

interface ApiLink { a: [number, number]; b: [number, number]; distance_km: number; clear: boolean; has_terrain: boolean; clearance_m: number | null }

const esc = (s: string) => s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));

export function MeshCoreMaybeMap({ sites, tile, coverageParams }: {
  sites: MeshCoreSite[];
  tile: { url: string; attribution: string; darkUrl?: string; darkAttribution?: string };
  coverageParams: CoverageParams;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<Map<number, maplibregl.Marker>>(new Map());
  const [dark, setDark] = useState(true);
  const [mapReady, setMapReady] = useState(false);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<number | null>(null);
  const [heightFt, setHeightFt] = useState(DEFAULT_HEIGHT_FT);
  const [showSites, setShowSites] = useState(true);
  const [showCoverage, setShowCoverage] = useState(true);
  const [showLinks, setShowLinks] = useState(false);
  const [linksLoading, setLinksLoading] = useState(false);
  const [linkStats, setLinkStats] = useState<{ clear: number; obstructed: number; unknown: number } | null>(null);

  useEffect(() => {
    try { if (localStorage.getItem("hopwatch_map_dark") === "0") setDark(false); } catch { /* ignore */ }
  }, []);

  // Predicted ground-coverage radius at the chosen tower height. Same for every site because they
  // share the one height and the default EIRP, which is exactly the "call them all 200 ft" view.
  const radiusKm = useMemo(
    () => coverageRadiusKm({ heightM: Math.max(1, heightFt * FT_TO_M) }, coverageParams),
    [heightFt, coverageParams],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter((s) => s.city.toLowerCase().includes(q) || s.county.toLowerCase().includes(q));
  }, [sites, query]);

  const coverageFC = useCallback((rKm: number) => ({
    type: "FeatureCollection" as const,
    features: sites.map((s) => ({
      type: "Feature" as const,
      geometry: { type: "Polygon" as const, coordinates: [circlePolygon({ lat: s.lat, lon: s.lon }, rKm * 1000)] },
      properties: {},
    })),
  }), [sites]);

  // Highlight a site: scale its marker up, open only its popup, and (optionally) fly to it.
  const select = useCallback((id: number, fly: boolean) => {
    setActiveId(id);
    const site = sites.find((s) => s.id === id) ?? null;
    markersRef.current.forEach((m, mid) => {
      const inner = m.getElement().firstElementChild as HTMLElement | null;
      if (inner) inner.style.transform = mid === id ? "scale(1.45)" : "scale(1)";
      const p = m.getPopup();
      if (p) {
        const open = p.isOpen();
        if (mid === id && !open) m.togglePopup();
        else if (mid !== id && open) m.togglePopup();
      }
    });
    if (fly && site && mapRef.current && mapReady) {
      mapRef.current.flyTo({ center: [site.lon, site.lat], zoom: 10, duration: 1100 });
    }
  }, [sites, mapReady]);

  // Build (and rebuild on dark toggle) the map, its layer sources, markers, and popups. Mirrors the
  // other HopWatch maps: raster base from the configured provider, keyless fallback if unset.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const base = dark
      ? { url: tile.darkUrl ?? DARK_TILES, attribution: tile.darkAttribution ?? DARK_ATTRIB }
      : { url: tile.url, attribution: tile.attribution };
    const popBg = dark ? "#141412" : "#ffffff";
    const popText = dark ? "#f2f1ed" : "#0b0b0a";
    const popFaint = dark ? "#8a8a84" : "#6f6e67";
    const ringShadow = dark ? "rgba(11,11,10,.85)" : "rgba(255,255,255,.9)";

    setMapReady(false);
    const map = new maplibregl.Map({
      container: el,
      style: { version: 8, sources: { base: { type: "raster", tiles: [base.url], tileSize: 256, attribution: base.attribution } }, layers: [{ id: "base", type: "raster", source: "base" }] },
      center: [-86.25, 41.1],
      zoom: 6.5,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;
    const markers = new Map<number, maplibregl.Marker>();
    markersRef.current = markers;

    map.on("load", () => {
      // Coverage rings and backbone links are canvas layers under the DOM markers; effects populate
      // them from state so they survive a dark-toggle rebuild.
      map.addSource("mcm-coverage", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "mcm-coverage-fill", type: "fill", source: "mcm-coverage", paint: { "fill-color": MARKER, "fill-opacity": 0.08 } });
      map.addLayer({ id: "mcm-coverage-line", type: "line", source: "mcm-coverage", paint: { "line-color": MARKER, "line-width": 1, "line-opacity": 0.4 } });

      map.addSource("mcm-links", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "mcm-links-line", type: "line", source: "mcm-links", layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2, "line-opacity": 0.75 } });

      const bounds = new maplibregl.LngLatBounds();
      for (const s of sites) {
        bounds.extend([s.lon, s.lat]);
        const wrap = document.createElement("div");
        wrap.style.cursor = "pointer";
        const dot = document.createElement("div");
        dot.style.cssText = `width:13px;height:13px;border-radius:9999px;background:${MARKER};box-shadow:0 0 0 3px ${ringShadow},0 1px 5px rgba(0,0,0,.5);transition:transform .15s ease;`;
        wrap.appendChild(dot);
        const html =
          `<div style="font:12px 'Segoe UI',system-ui;min-width:150px;background:${popBg};color:${popText};` +
          `border:1px solid ${MARKER};border-radius:8px;padding:8px 10px;box-shadow:0 4px 14px rgba(0,0,0,.5)">` +
          `<div style="font-weight:700;font-size:11px;letter-spacing:.06em;color:${MARKER}">CANDIDATE SITE</div>` +
          `<div style="font-weight:700;margin-top:1px">${esc(s.city)}</div>` +
          `<div style="color:${popFaint};margin-top:2px">${esc(s.county)} County</div>` +
          `<div style="color:${popFaint};margin-top:3px;font-variant-numeric:tabular-nums">${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}</div>` +
          `</div>`;
        const popup = new maplibregl.Popup({ closeButton: false, offset: 12, className: "hw-popup" }).setHTML(html);
        const marker = new maplibregl.Marker({ element: wrap, anchor: "center" }).setLngLat([s.lon, s.lat]).setPopup(popup).addTo(map);
        wrap.addEventListener("click", (e) => { e.stopPropagation(); select(s.id, true); });
        markers.set(s.id, marker);
      }
      if (sites.length) map.fitBounds(bounds, { padding: 56, maxZoom: 10, duration: 0 });
      setMapReady(true);
    });

    return () => { setMapReady(false); map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  // Sites layer on/off.
  useEffect(() => {
    if (!mapReady) return;
    markersRef.current.forEach((m) => { m.getElement().style.display = showSites ? "" : "none"; });
  }, [mapReady, showSites]);

  // Coverage layer: redraw rings when the height (radius) or the toggle changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource("mcm-coverage") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(showCoverage ? coverageFC(radiusKm) : EMPTY_FC);
  }, [mapReady, radiusKm, showCoverage, coverageFC]);

  // Backbone-links layer: fetch terrain LOS for the candidate pairs at the current height. Debounced
  // so dragging the height field does not fire a request per keystroke.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = () => map.getSource("mcm-links") as maplibregl.GeoJSONSource | undefined;
    if (!showLinks) { src()?.setData(EMPTY_FC); setLinksLoading(false); setLinkStats(null); return; }

    let cancelled = false;
    setLinksLoading(true);
    const t = setTimeout(() => {
      fetch(`/api/v1/mesh-core-maybe/links?height_ft=${Math.round(heightFt)}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((data: { links: ApiLink[] }) => {
          if (cancelled) return;
          let clear = 0, obstructed = 0, unknown = 0;
          const features = data.links.map((l) => {
            const color = !l.has_terrain ? LINK_GRAY : l.clear ? LINK_GREEN : LINK_RED;
            if (!l.has_terrain) unknown++; else if (l.clear) clear++; else obstructed++;
            return { type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: [l.a, l.b] }, properties: { color } };
          });
          src()?.setData({ type: "FeatureCollection", features });
          setLinkStats({ clear, obstructed, unknown });
          setLinksLoading(false);
        })
        .catch(() => { if (!cancelled) setLinksLoading(false); });
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [mapReady, showLinks, heightFt]);

  const layerBox = "flex items-center gap-1.5 text-[13px] text-ink";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search city or county..."
          className="h-9 w-full max-w-[14rem] rounded-md border border-line bg-raised px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
        />
        <div className="flex items-center gap-3">
          <span className="text-[13px] text-ink-faint">Layers:</span>
          <label className={layerBox}><input type="checkbox" checked={showSites} onChange={(e) => setShowSites(e.target.checked)} /> Sites</label>
          <label className={layerBox}><input type="checkbox" checked={showCoverage} onChange={(e) => setShowCoverage(e.target.checked)} /> Coverage</label>
          <label className={layerBox}><input type="checkbox" checked={showLinks} onChange={(e) => setShowLinks(e.target.checked)} /> Backbone links</label>
        </div>
        <label className="flex items-center gap-2 text-[13px] text-ink">
          Height (ft)
          <input
            type="number"
            min={1}
            value={String(heightFt)}
            onChange={(e) => setHeightFt(Number(e.target.value))}
            className="h-9 w-20 rounded-md border border-line bg-raised px-2 text-[13px] text-ink focus:border-accent focus:outline-none"
          />
        </label>
        <label className="ml-auto flex items-center gap-2 text-[13px] text-ink">
          <input
            type="checkbox"
            checked={dark}
            onChange={(e) => { setDark(e.target.checked); try { localStorage.setItem("hopwatch_map_dark", e.target.checked ? "1" : "0"); } catch { /* ignore */ } }}
          /> Dark
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-faint">
        <span className="tabular-nums">~{radiusKm.toFixed(1)} km coverage radius at {heightFt} ft</span>
        <span className="tabular-nums">{filtered.length} of {sites.length} sites</span>
        {showLinks && (
          linksLoading
            ? <span>computing terrain links...</span>
            : linkStats
              ? <span>
                  <span style={{ color: LINK_GREEN }}>{linkStats.clear} clear</span>
                  {", "}<span style={{ color: LINK_RED }}>{linkStats.obstructed} obstructed</span>
                  {linkStats.unknown > 0 ? <>{", "}<span style={{ color: LINK_GRAY }}>{linkStats.unknown} unknown</span></> : null}
                </span>
              : null
        )}
      </div>

      <div className="flex flex-col gap-3 md:flex-row" style={{ height: 560 }}>
        <div className="w-full shrink-0 overflow-y-auto rounded-lg border border-line md:w-80">
          {filtered.length === 0 ? (
            <div className="p-4 text-[13px] text-ink-faint">No matching sites.</div>
          ) : (
            <ul className="divide-y divide-line">
              {filtered.map((s) => (
                <li key={s.id}>
                  <button
                    onClick={() => select(s.id, true)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors",
                      activeId === s.id ? "bg-raised" : "hover:bg-raised/60",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-ink">{s.city}</span>
                      <span className="block truncate text-[12px] text-ink-faint">{s.county} County</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-ink-faint tabular-nums">{s.lat.toFixed(2)}, {s.lon.toFixed(2)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div ref={ref} className="h-full min-h-[360px] w-full flex-1 overflow-hidden rounded-lg border border-line" />
      </div>
    </div>
  );
}
