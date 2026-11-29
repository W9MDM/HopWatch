"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { CLUSTER_COLORS, clusterColor } from "../lib/clustercolors.ts";

export interface ClusterPoint { node_id: number; lat: number; lon: number; cluster: number; name: string | null }
export interface ClusterLegend { cluster: number; label: string; size: number }


// Sub-mesh map: every positioned node colored by its Louvain cluster. Follows the map
// conventions: controls + legend above the canvas, themed hw-popup on click.
export function ClusterMap({ points, legend, tile }: {
  points: ClusterPoint[];
  legend: ClusterLegend[];
  tile: { url: string; attribution: string; darkUrl?: string; darkAttribution?: string };
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [dark, setDark] = useState(true);
  const [only, setOnly] = useState<number | null>(null);

  useEffect(() => {
    if (!wrapRef.current || !points.length) return;
    const url = dark ? tile.darkUrl ?? tile.url : tile.url;
    const attribution = (dark ? tile.darkAttribution ?? tile.attribution : tile.attribution) || "";
    const map = new maplibregl.Map({
      container: wrapRef.current,
      style: { version: 8, sources: { base: { type: "raster", tiles: [url], tileSize: 256, attribution } }, layers: [{ id: "base", type: "raster", source: "base" }] },
      center: [points[0]!.lon, points[0]!.lat],
      zoom: 8,
      attributionControl: { compact: true },
    });
    map.on("load", () => {
      const shown = only == null ? points : points.filter((p) => p.cluster === only);
      map.addSource("clusters", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: shown.map((p) => ({
            type: "Feature" as const,
            properties: { color: clusterColor(p.cluster), name: p.name ?? `!${(p.node_id >>> 0).toString(16).padStart(8, "0")}`, node_id: p.node_id, cluster: p.cluster },
            geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
          })),
        },
      });
      map.addLayer({
        id: "clusters", type: "circle", source: "clusters",
        paint: { "circle-radius": 5.5, "circle-color": ["get", "color"], "circle-stroke-color": dark ? "#0b0b0a" : "#ffffff", "circle-stroke-width": 1.5, "circle-opacity": 0.95 },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnMove: true, offset: 10, className: "hw-popup" });
      map.on("click", "clusters", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const pr = f.properties as { name: string; node_id: number; cluster: number };
        const lg = legend.find((l) => l.cluster === Number(pr.cluster));
        // Themed inner card (the .hw-popup wrapper itself is transparent, see globals.css).
        const el = document.createElement("div");
        el.style.cssText = `font:12px 'Segoe UI',system-ui;min-width:180px;background:${dark ? "#141412" : "#ffffff"};color:${dark ? "#f2f1ed" : "#1c1c1a"};border:1px solid ${clusterColor(Number(pr.cluster))};border-radius:8px;padding:8px 10px;box-shadow:0 4px 14px rgba(0,0,0,.5)`;
        const a = document.createElement("a");
        a.href = `/nodes/${pr.node_id}`;
        a.textContent = pr.name;
        a.style.cssText = "font-weight:600;color:inherit";
        const sub = document.createElement("div");
        sub.style.cssText = "font-size:11px;opacity:.7;margin-top:2px";
        sub.textContent = lg ? `Sub-mesh: ${lg.label} (${lg.size} nodes)` : "Sub-mesh";
        el.append(a, sub);
        popup.setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number]).setDOMContent(el).addTo(map);
      });
      map.on("mouseenter", "clusters", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "clusters", () => { map.getCanvas().style.cursor = ""; });
      const b = new maplibregl.LngLatBounds([shown[0]?.lon ?? 0, shown[0]?.lat ?? 0], [shown[0]?.lon ?? 0, shown[0]?.lat ?? 0]);
      for (const p of shown) b.extend([p.lon, p.lat]);
      if (shown.length > 1) map.fitBounds(b, { padding: 40, maxZoom: 12, duration: 0 });
    });
    return () => { map.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark, only]);

  if (!points.length) return <div className="rounded-xl border border-line bg-raised/40 p-4 text-[13px] text-ink-faint">No cluster members have a GPS position to map.</div>;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-mute">
        <button className="btn btn-outline h-7 px-2 text-[12px]" onClick={() => setDark((v) => !v)}>{dark ? "Light" : "Dark"} map</button>
        <button className={`btn btn-outline h-7 px-2 text-[12px] ${only == null ? "border-accent text-ink" : ""}`} onClick={() => setOnly(null)}>All</button>
        {legend.map((l) => (
          <button
            key={l.cluster}
            className={`flex items-center gap-1 rounded-md border px-2 py-0.5 ${only === l.cluster ? "border-accent text-ink" : "border-line"}`}
            onClick={() => setOnly((v) => (v === l.cluster ? null : l.cluster))}
            title={`Show only this sub-mesh (${l.size} nodes)`}
          >
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: clusterColor(l.cluster) }} />
            {l.label} <span className="text-ink-faint">{l.size}</span>
          </button>
        ))}
        {legend.length > CLUSTER_COLORS.length && <span className="text-ink-faint">colors repeat after {CLUSTER_COLORS.length}</span>}
      </div>
      <div ref={wrapRef} className="h-[56vh] w-full overflow-hidden rounded-xl border border-line bg-canvas" />
    </div>
  );
}
