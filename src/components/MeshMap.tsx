"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { formatNodeId } from "../meshtastic/types.ts";
import { buildNodeElement, DARK_TILES, DARK_ATTRIB, estColor, NODE_TYPES, matchesNodeType, matchesModel, modelOptions, readModelParam, writeModelParam, storedStepIndex } from "../lib/mapicons.ts";
import { circlePolygon, isPlausibleLatLon } from "../lib/geo.ts";
import { MapLegend } from "./MapLegend.tsx";
import { MapLayersPanel, AGE_STEPS, withinAge, ageStepForMinutes, NEW_STEPS, isNewWithin, HOP_STEPS, withinHops } from "./MapLayersPanel.tsx";
import { cn } from "../lib/cn.ts";

export interface HeardEntry { gateway_id: number; name: string | null; broker: string | null; status: string; rssi: number | null }
export interface MapNode {
  node_id: number; long_name: string | null; short_name: string | null; role: string | null;
  hw_model: string | null; firmware_version: string | null; is_gateway: number; is_relay: number;
  latitude: number; longitude: number; altitude_m: number | null;
  last_seen_at: string | null; first_seen_at: string | null; hops: number | null; direct_gateways: number; best_rssi: number | null;
  total_packet_count: number; total_reception_count: number;
  battery: number | null; voltage: number | null; chan_util: number | null;
  position_source: "gps" | "estimated"; confidence_radius_m: number | null; method_tier: number | null;
  est_receiver_count: number | null; possibly_mobile: number | null; estimate_computed_at: string | null;
  heard_by?: HeardEntry[];
}
export interface MapLink { gateway_id: number; node_id: number; status: string; last_rssi: number | null }
// A terrain-vs-measured verdict for one real direct link (see getLinkComparison). Carries node ids,
// not coordinates, so the map draws each line between the dots it already shows.
export interface LinkComparison {
  a_id: number; b_id: number;
  cls: "confirmed" | "terrain_limited" | "beats_terrain" | "underperforms";
  clearance_m: number; distance_km: number | null; margin_db: number;
}
// Fixed, theme-independent colours (they must read on both base maps): green/amber agree, purple/red
// disagree. Disagreements are drawn bolder so they stand out as the point of the layer.
const COMPARE_CLASS: Record<LinkComparison["cls"], { color: string; label: string; disagree: boolean }> = {
  confirmed:       { color: "#3f9e63", label: "terrain clear, signal strong", disagree: false },
  terrain_limited: { color: "#d9892b", label: "terrain blocked, signal weak", disagree: false },
  beats_terrain:   { color: "#8b5cf6", label: "terrain blocked, signal strong (beats terrain)", disagree: true },
  underperforms:   { color: "#d92b2b", label: "terrain clear, signal weak (underperforms)", disagree: true },
};
interface TileConfig { url: string; attribution: string; darkUrl?: string; darkAttribution?: string }
interface Filter { broker?: string; channelId?: string }
export interface LinkTypes { direct: boolean; relayed: boolean; neighbor: boolean }
const DEFAULT_LINK_TYPES: LinkTypes = { direct: true, relayed: false, neighbor: false };

const GOLDEN = 2.399963229728653;

// Show only the link types the user has enabled. direct = gateway heard the node directly,
// relayed = heard via a relay, neighbor = node-to-node adjacency from NeighborInfo.
function filterLinks(links: MapLink[], types: LinkTypes): MapLink[] {
  return links.filter((l) => (types as unknown as Record<string, boolean>)[l.status] === true);
}

function heardHtml(entries: HeardEntry[] | undefined, popFaint: string, popText: string): string {
  if (!entries || entries.length === 0) return "";
  const rows = entries
    .map((e) => {
      const gw = e.name ? e.name.replace(/[&<>]/g, "") : "!" + e.gateway_id.toString(16).padStart(8, "0");
      // broker "node" = our own station receiver heard this over the air (no MQTT
      // involved); every other entry is an RF hearing reported through that broker.
      const via = e.broker === "node"
        ? ` <span style="color:#4ade80;font-weight:600">via RF (station)</span>`
        : e.broker ? ` <span style="color:${popFaint}">via ${e.broker.replace(/[&<>]/g, "")}</span>` : "";
      const sig = e.rssi != null ? ` ${e.rssi}dBm` : "";
      // Non-color encoding (accessibility): direct = filled dot, relayed = hollow ring, so the
      // distinction survives colorblindness. Color is kept as a redundant cue.
      const dot = e.status === "direct" ? "#4ade80" : "#fbbf24";
      const mark = e.status === "direct"
        ? `background:${dot}`
        : `border:1.5px solid ${dot};box-sizing:border-box`;
      return `<div style="display:flex;align-items:center;gap:5px"><span title="${e.status}" style="width:7px;height:7px;border-radius:50%;${mark};flex:none"></span><span style="color:${popText}">${gw}</span>${via}<span style="color:${popFaint};margin-left:auto">${sig}</span></div>`;
    })
    .join("");
  return `<div style="margin-top:6px;padding-top:5px;border-top:1px solid ${popFaint}33"><div style="color:${popFaint};margin-bottom:2px">Heard over RF by <span style="opacity:.8">(green = direct, yellow = relayed)</span></div>${rows}</div>`;
}
const TIER_LABEL: Record<number, string> = { 1: "1 receiver", 2: "2 receivers", 3: "multilateration (3+)" };

function linkColor(status: string, dark: boolean): string {
  if (status === "direct") return dark ? "#4ade80" : "#15803d";
  if (status === "relayed") return dark ? "#fbbf24" : "#b45309";
  if (status === "neighbor") return dark ? "#60a5fa" : "#2563eb";
  return dark ? "#e5e7eb" : "#334155";
}
function ageStr(ts: string | null): string {
  if (!ts) return "unknown";
  const ms = new Date(ts.replace(" ", "T") + "Z").getTime();
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
const esc = (s: string) => s.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));

function jitteredPositions(nodes: MapNode[]): Map<number, [number, number]> {
  const groups = new Map<string, MapNode[]>();
  for (const n of nodes) {
    const key = `${n.latitude.toFixed(5)},${n.longitude.toFixed(5)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(n);
  }
  const out = new Map<number, [number, number]>();
  for (const group of groups.values()) {
    if (group.length === 1) { out.set(group[0]!.node_id, [group[0]!.longitude, group[0]!.latitude]); continue; }
    group.forEach((n, i) => {
      const ang = i * GOLDEN;
      const rad = 0.00006 * (1 + Math.floor(i / 8));
      out.set(n.node_id, [n.longitude + rad * Math.cos(ang), n.latitude + rad * Math.sin(ang)]);
    });
  }
  return out;
}

// MeshCore nodes rendered on the same canvas as the Meshtastic layer, so an operator can see
// both networks at once. Shape (hexagon) encodes the network; the colour is a fixed MeshCore
// orange rather than the Meshtastic hop scale, because MeshCore adverts do not carry a hop count.
export interface MeshCoreMapNode {
  pubkey: string; name: string | null; role: string | null;
  lat: number; lon: number; last_heard: string | null;
  source_id?: string | null;
}

export function MeshMap({ nodes, links, tile, brokers, channels, filter, canClaim = false, defaultMaxAgeMin = 0, defaultCenter = null, comparison = [], canCompare = false, meshcoreNodes = [] }: {
  nodes: MapNode[]; links: MapLink[]; tile: TileConfig;
  brokers: string[]; channels: string[]; filter: Filter; canClaim?: boolean; defaultMaxAgeMin?: number;
  defaultCenter?: { lat: number; lon: number; zoom: number } | null;
  comparison?: LinkComparison[]; canCompare?: boolean;
  meshcoreNodes?: MeshCoreMapNode[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [dark, setDark] = useState(true);
  const [labels, setLabels] = useState(true);
  const [shortNames, setShortNames] = useState(false);
  const [showEst, setShowEst] = useState(true);
  const [showAccuracy, setShowAccuracy] = useState(true);
  // RF-heard only: hide nodes with no RF reception (direct or relayed) in the last 24h,
  // i.e. nodes present only via their own MQTT uplink. hops is RF-derived, so null = no RF.
  const [rfOnly, setRfOnly] = useState(false);
  const [ageIdx, setAgeIdx] = useState(ageStepForMinutes(defaultMaxAgeMin));
  const [newIdx, setNewIdx] = useState(0); // "New nodes" filter (first-seen window); 0 = Off
  const [hopIdx, setHopIdx] = useState(HOP_STEPS.length - 1); // "Max hops"; last step = All
  const [nodeType, setNodeType] = useState("all");
  const [model, setModel] = useState(""); // hardware model; "" = all (URL ?model=, see mapicons)
  const models = useMemo(() => modelOptions(nodes.map((n) => n.hw_model)), [nodes]);
  const [linkTypes, setLinkTypes] = useState<LinkTypes>(DEFAULT_LINK_TYPES);
  // Terrain-vs-measured overlay (link-budget module only). Off by default; opt-in like other layers.
  const [showCompare, setShowCompare] = useState(false);
  // MeshCore overlay. Controlled by a persistent localStorage toggle; defaults on when the server
  // passes any meshcore nodes, off otherwise so a Meshtastic-only install shows no extra chrome.
  const [showMeshCore, setShowMeshCore] = useState(meshcoreNodes.length > 0);
  // Meshtastic layer toggle. Default on since Meshtastic is the primary network; lets a viewer who
  // wants to look at MeshCore in isolation hide the Meshtastic nodes, links, and estimates.
  const [showMeshtastic, setShowMeshtastic] = useState(true);
  // Per-source MeshCore filter (local / chimesh / okimesh / ...). Derived from the source_id each
  // mc_node row carries; each source gets its own on/off so a viewer can isolate one network inside
  // the MeshCore overlay. Missing entry = on (defaults to visible when a new source first appears).
  const [mcSourceOff, setMcSourceOff] = useState<Record<string, boolean>>({});
  const mcSources = useMemo(() => {
    const seen = new Map<string, number>();
    for (const m of meshcoreNodes) {
      const id = (m.source_id || "local").toString();
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
    return Array.from(seen.entries()).map(([id, count]) => ({ id, count }));
  }, [meshcoreNodes]);
  const sourceOn = (id: string) => !mcSourceOff[id];
  const toggleSource = (id: string) => {
    setMcSourceOff((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try { localStorage.setItem("hopwatch_map_mc_source_off", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const persist = (key: string, v: boolean) => { try { localStorage.setItem(key, v ? "1" : "0"); } catch { /* ignore */ } };
  const setLink = (k: keyof LinkTypes, v: boolean) => {
    setLinkTypes((prev) => { const next = { ...prev, [k]: v }; try { localStorage.setItem("hopwatch_map_linktypes", JSON.stringify(next)); } catch { /* ignore */ } return next; });
  };

  useEffect(() => {
    if (typeof localStorage === "undefined") return;
    if (localStorage.getItem("hopwatch_map_dark") === "0") setDark(false);
    if (localStorage.getItem("hopwatch_map_labels") === "0") setLabels(false);
    if (localStorage.getItem("hopwatch_map_shortnames") === "1") setShortNames(true);
    if (localStorage.getItem("hopwatch_map_estimated") === "0") setShowEst(false);
    if (localStorage.getItem("hopwatch_map_accuracy") === "0") setShowAccuracy(false);
    if (localStorage.getItem("hopwatch_map_rfonly") === "1") setRfOnly(true);
    if (localStorage.getItem("hopwatch_map_compare") === "1") setShowCompare(true);
    const mcPref = localStorage.getItem("hopwatch_map_show_meshcore");
    if (mcPref === "0") setShowMeshCore(false);
    else if (mcPref === "1") setShowMeshCore(true);
    if (localStorage.getItem("hopwatch_map_show_meshtastic") === "0") setShowMeshtastic(false);
    try {
      const raw = localStorage.getItem("hopwatch_map_mc_source_off");
      if (raw) setMcSourceOff(JSON.parse(raw) as Record<string, boolean>);
    } catch { /* ignore */ }
    // Max-age is not persisted per-browser: the admin-configured default is authoritative and
    // the slider is a live, non-sticky adjustment (see defaultMaxAgeMin).
    try {
      const raw = localStorage.getItem("hopwatch_map_linktypes");
      if (raw) { const p = JSON.parse(raw); setLinkTypes({ direct: !!p.direct, relayed: !!p.relayed, neighbor: !!p.neighbor }); }
    } catch { /* keep defaults */ }
    const nt = localStorage.getItem("hopwatch_map_type");
    if (nt) setNodeType(nt);
    setModel(readModelParam());
    const ni = Number(localStorage.getItem("hopwatch_map_newnodes"));
    if (Number.isInteger(ni) && ni > 0 && ni < NEW_STEPS.length) setNewIdx(ni);
    const hi = storedStepIndex(localStorage.getItem("hopwatch_map_maxhops"), HOP_STEPS.length);
    if (hi !== null) setHopIdx(hi);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const maxMin = AGE_STEPS[ageIdx]!.min;
    const newHours = NEW_STEPS[newIdx]!.hours;
    const maxHops = HOP_STEPS[hopIdx]!.max;
    // A row with an impossible coordinate would make maplibre throw and blank the whole map.
    const aged = nodes.filter((n) => isPlausibleLatLon(n.latitude, n.longitude) && withinAge(n.last_seen_at, maxMin) && isNewWithin(n.first_seen_at, newHours) && withinHops(n.hops, maxHops) && matchesNodeType(n.role, !!n.is_gateway, nodeType) && matchesModel(n.hw_model, model));
    // RF-only applies to real-position nodes; estimated ones have their own toggle and are
    // RF-derived by construction (estimation uses direct RF receptions).
    const real = aged.filter((n) => n.position_source !== "estimated" && (!rfOnly || n.hops != null));
    const estimated = showEst ? aged.filter((n) => n.position_source === "estimated") : [];
    const jpos = jitteredPositions(real);
    const at = (id: number): [number, number] | null => jpos.get(id) ?? null;
    const start = real[0] ? at(real[0].node_id) : estimated[0] ? [estimated[0].longitude, estimated[0].latitude] as [number, number] : null;
    const base = dark ? { url: tile.darkUrl ?? DARK_TILES, attribution: tile.darkAttribution ?? DARK_ATTRIB } : { url: tile.url, attribution: tile.attribution };

    const map = new maplibregl.Map({
      container: el,
      style: { version: 8, sources: { base: { type: "raster", tiles: [base.url], tileSize: 256, attribution: base.attribution } }, layers: [{ id: "base", type: "raster", source: "base" }] },
      // Admin-configured default center wins; else fit to the first node; else world view.
      center: defaultCenter ? [defaultCenter.lon, defaultCenter.lat] : start ?? [0, 20],
      zoom: defaultCenter ? defaultCenter.zoom : start ? 9 : 1.5,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const markers: maplibregl.Marker[] = [];
    const popup = new maplibregl.Popup({ closeButton: false, closeOnMove: true, offset: 18, className: "hw-popup" });

    // Keep-open handling so the transient hover popup can host a clickable Claim button:
    // moving the pointer from the marker into the popup cancels the scheduled close.
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelClose = () => { if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; } };
    const scheduleClose = () => { cancelClose(); closeTimer = setTimeout(() => popup.remove(), 160); };
    const wireClaim = (el: HTMLElement, node: { id: number; name: string; lat: number; lng: number; role: string | null }) => {
      const btn = el.querySelector<HTMLButtonElement>("[data-claim]");
      if (!btn) return;
      btn.onclick = async (ev) => {
        ev.stopPropagation();
        btn.disabled = true; const orig = btn.textContent; btn.textContent = "Claiming...";
        try {
          const r = await fetch("/api/v1/owned/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ num_id: node.id, name: node.name, lat: node.lat, lng: node.lng, role: node.role }) });
          const d = await r.json().catch(() => ({}));
          if (r.ok && (d.status === "claimed" || d.status === "mine")) { btn.textContent = d.status === "mine" ? "You own this node" : "Claimed ✓"; btn.style.opacity = "0.7"; }
          else { btn.textContent = d.error ?? "Claim failed"; btn.disabled = false; if (btn.textContent === orig) btn.textContent = "Claim failed"; }
        } catch { btn.textContent = "Claim failed"; btn.disabled = false; }
      };
    };
    const showPopup = (c: [number, number], html: string, claim?: { id: number; name: string; lat: number; lng: number; role: string | null }) => {
      cancelClose();
      popup.setLngLat(c).setHTML(html).addTo(map);
      const el = popup.getElement();
      if (el) {
        if (!el.dataset.hwWired) { el.dataset.hwWired = "1"; el.addEventListener("mouseenter", cancelClose); el.addEventListener("mouseleave", scheduleClose); }
        if (claim) wireClaim(el, claim);
      }
    };

    const linkFeatures = (showMeshtastic ? filterLinks(links, linkTypes) : [])
      .map((l) => {
        const g = at(l.gateway_id), n = at(l.node_id);
        if (!g || !n) return null;
        return { type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: [g, n] }, properties: { color: linkColor(l.status, dark), w: l.status === "direct" ? 3.5 : l.status === "neighbor" ? 2 : 2.5, status: l.status } };
      })
      .filter((f): f is NonNullable<typeof f> => f !== null);

    const estCircles = (showAccuracy ? estimated : []).map((n) => ({
      type: "Feature" as const,
      geometry: { type: "Polygon" as const, coordinates: [circlePolygon({ lat: n.latitude, lon: n.longitude }, n.confidence_radius_m ?? 500)] },
      properties: {},
    }));

    // Terrain-vs-measured lines resolve to the same dot positions as everything else via at(); a pair
    // whose endpoints are filtered out this view is simply skipped. Disagreements draw bold, the
    // agreements thin and faint, so the eye lands on the mismatches.
    const compareFeatures = (showCompare ? comparison : [])
      .map((c) => {
        const a = at(c.a_id), b = at(c.b_id);
        if (!a || !b) return null;
        const meta = COMPARE_CLASS[c.cls];
        return {
          type: "Feature" as const,
          geometry: { type: "LineString" as const, coordinates: [a, b] },
          properties: {
            color: meta.color, w: meta.disagree ? 3.5 : 1.5, op: meta.disagree ? 0.95 : 0.5,
            cls: c.cls, clearance: c.clearance_m, margin: c.margin_db, dist: c.distance_km ?? -1,
          },
        };
      })
      .filter((f): f is NonNullable<typeof f> => f !== null);

    const popBg = dark ? "#141412" : "#ffffff";
    const popBorder = dark ? "#272725" : "#d4d4d4";
    const popText = dark ? "#f2f1ed" : "#0b0b0a";
    const popFaint = dark ? "#8a8a84" : "#6f6e67";
    const est = estColor(dark);
    const row = (label: string, val: string) => `<div style="display:flex;justify-content:space-between;gap:12px"><span style="color:${popFaint}">${label}</span><span style="color:${popText}">${val}</span></div>`;

    map.on("load", () => {
      map.addSource("links", { type: "geojson", data: { type: "FeatureCollection", features: linkFeatures } });
      // Direct/neighbor links are solid; relayed links are drawn DASHED because the straight
      // gateway<->node line is not the actual RF path (the packet arrived via a relay). The dash
      // signals "heard via a relay, not a direct hop" (path honesty).
      map.addLayer({ id: "links", type: "line", source: "links", filter: ["!=", ["get", "status"], "relayed"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "w"], "line-opacity": 0.95 } });
      map.addLayer({ id: "links-relayed", type: "line", source: "links", filter: ["==", ["get", "status"], "relayed"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "w"], "line-opacity": 0.9, "line-dasharray": [2, 2] } });

      // Translucent confidence circles for estimated positions (drawn under the markers).
      map.addSource("est-circles", { type: "geojson", data: { type: "FeatureCollection", features: estCircles } });
      map.addLayer({ id: "est-fill", type: "fill", source: "est-circles", paint: { "fill-color": est, "fill-opacity": 0.12 } });
      map.addLayer({ id: "est-outline", type: "line", source: "est-circles", paint: { "line-color": est, "line-width": 1.5, "line-opacity": 0.6, "line-dasharray": [2, 2] } });

      // Terrain-vs-measured overlay (drawn under the markers). Click a line for the two numbers behind
      // its verdict: the terrain clearance predicted and the SNR margin actually measured.
      map.addSource("compare", { type: "geojson", data: { type: "FeatureCollection", features: compareFeatures } });
      map.addLayer({ id: "compare-links", type: "line", source: "compare", layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "w"], "line-opacity": ["get", "op"] } });
      map.on("mouseenter", "compare-links", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "compare-links", () => { map.getCanvas().style.cursor = ""; });
      map.on("click", "compare-links", (e) => {
        const f = e.features?.[0]; if (!f) return;
        const p = f.properties as { cls: LinkComparison["cls"]; clearance: number; margin: number; dist: number };
        const meta = COMPARE_CLASS[p.cls];
        const clr = Number(p.clearance), dist = Number(p.dist);
        const html =
          `<div style="font:12px 'Segoe UI',system-ui;min-width:220px;background:${popBg};color:${popText};` +
          `border:1px solid ${popBorder};border-radius:8px;padding:9px 11px;box-shadow:0 4px 14px rgba(0,0,0,.5)">` +
          `<div style="font-weight:700;font-size:11px;letter-spacing:.06em;color:${meta.color}">${meta.disagree ? "DISAGREEMENT" : "AGREEMENT"}</div>` +
          `<div style="font-weight:600;font-size:12px;margin:2px 0 6px">${esc(meta.label)}</div>` +
          `<div style="display:grid;gap:2px">` +
          row("Terrain predicts", `${clr.toFixed(0)} m ${clr >= 0 ? "clear" : "obstructed"}`) +
          row("Radio measured", `${Number(p.margin).toFixed(1)} dB above floor`) +
          (dist >= 0 ? row("Distance", `${dist.toFixed(1)} km`) : "") +
          `</div></div>`;
        showPopup(e.lngLat.toArray() as [number, number], html);
      });

      // MeshCore layer goes in FIRST so it becomes the bottom layer of HTML markers: a dense cluster
      // of hexagons (hundreds of nodes in one metro) was painting on top of the Meshtastic icons and
      // reading as a giant orange blob. Keeping it underneath lets the Meshtastic markers and link
      // lines read through; the hexagons also get a slight transparency so overlapping shapes no
      // longer merge into a solid mass. No link lines (MeshCore adverts carry no edges). Skipped
      // silently when showMeshCore is false or no meshcore nodes were supplied.
      if (showMeshCore) {
        const mcColor = "#f97316"; // orange-500
        const mcFill = "rgba(249,115,22,0.7)"; // same hue, 70% opacity, so dense clusters do not blob
        const mcSize = 18;
        for (const m of meshcoreNodes) {
          if (!isPlausibleLatLon(m.lat, m.lon)) continue;
          const sid = (m.source_id || "local").toString();
          if (mcSourceOff[sid]) continue;
          const c: [number, number] = [m.lon, m.lat];
          const name = m.name ?? m.pubkey.slice(0, 8);
          // Mirror lib/mapicons.ts buildNodeElement exactly: OUTER div is unpositioned and only
          // carries the cursor; MapLibre wraps this in its own absolute container and anchors on
          // its offset box. INNER div is the sized, position-relative container that holds the
          // hexagon and the absolutely-positioned label. Deviating from this (setting position or
          // explicit size on the outer div) nudges MapLibre's anchor calculation, which was
          // placing MeshCore hexagons hundreds of pixels off their geographic coordinates at low
          // zooms (seen as a vertical column of hexagons marching south of the US).
          const elm = document.createElement("div");
          elm.style.cursor = "pointer";
          elm.title = `${name} (MeshCore ${m.role ?? "node"})`;
          const inner = document.createElement("div");
          inner.style.cssText = `position:relative;width:${mcSize}px;height:${mcSize}px`;
          const hex = document.createElement("div");
          hex.style.cssText = `width:${mcSize}px;height:${mcSize}px;background:${mcFill};clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);filter:drop-shadow(0 0 2px ${dark ? "rgba(0,0,0,.9)" : "rgba(255,255,255,.9)"})`;
          inner.appendChild(hex);
          if (labels) {
            const label = document.createElement("div");
            label.textContent = name;
            label.style.cssText = `position:absolute;top:${mcSize + 2}px;left:50%;transform:translateX(-50%);font:600 11px system-ui;color:${mcColor};text-shadow:${dark ? "0 1px 2px #000" : "0 1px 2px #fff"};white-space:nowrap;pointer-events:none`;
            inner.appendChild(label);
          }
          elm.appendChild(inner);
          const html =
            `<div style="font:12px 'Segoe UI',system-ui;min-width:220px;background:${popBg};color:${popText};border:1px solid ${mcColor};border-radius:8px;padding:9px 11px;box-shadow:0 4px 14px rgba(0,0,0,.5)">` +
            `<div style="font-weight:700;font-size:11px;letter-spacing:.06em;color:${mcColor}">MESHCORE</div>` +
            `<div style="font-weight:700;font-size:13px;margin-top:2px">${esc(name)}</div>` +
            `<div style="color:${popFaint};font-family:monospace;font-size:10px;margin-bottom:6px;word-break:break-all">${esc(m.pubkey)}</div>` +
            `<div style="display:grid;gap:2px">` +
            row("Role", esc(m.role ?? "unknown")) +
            row("Position", `${m.lat.toFixed(4)}, ${m.lon.toFixed(4)}`) +
            row("Last heard", ageStr(m.last_heard)) +
            `</div></div>`;
          elm.addEventListener("mouseenter", () => showPopup(c, html));
          elm.addEventListener("mouseleave", scheduleClose);
          markers.push(new maplibregl.Marker({ element: elm, anchor: "center" }).setLngLat(c).addTo(map));
        }
      }

      if (showMeshtastic) for (const n of real) {
        const c = at(n.node_id);
        if (!c) continue;
        const name = n.long_name ?? n.short_name ?? formatNodeId(n.node_id);
        const labelName = shortNames ? (n.short_name ?? n.long_name ?? formatNodeId(n.node_id)) : name;
        const elm = buildNodeElement({ name: labelName, role: n.role, isGateway: !!n.is_gateway, hops: n.hops, dark, showLabel: labels });
        const hopsTxt = n.hops === null || n.hops < 0 ? "hops unknown" : n.hops === 0 ? "direct (0 hops)" : `${n.hops} hop${n.hops === 1 ? "" : "s"} away`;
        const kinds = [n.is_gateway ? "gateway" : "", n.is_relay ? "relay" : ""].filter(Boolean).join(" · ");
        const html =
          `<div style="font:12px 'Segoe UI',system-ui;min-width:210px;background:${popBg};color:${popText};` +
          `border:1px solid ${popBorder};border-radius:8px;padding:9px 11px;box-shadow:0 4px 14px rgba(0,0,0,.5)">` +
          `<div style="font-weight:700;font-size:13px">${esc(name)}</div>` +
          `<div style="color:${popFaint};font-family:monospace;font-size:11px;margin-bottom:6px">${formatNodeId(n.node_id)}${kinds ? " · " + kinds : ""}</div>` +
          `<div style="display:grid;gap:2px">` +
          row("Role", esc(n.role ?? "unknown")) +
          (n.hw_model ? row("Hardware", esc(n.hw_model)) : "") +
          (n.firmware_version ? row("Firmware", esc(n.firmware_version)) : "") +
          row("Distance", hopsTxt) +
          row("Heard by", `${n.direct_gateways} gateway${n.direct_gateways === 1 ? "" : "s"} direct`) +
          (n.best_rssi ? row("Best signal", `${n.best_rssi} dBm`) : "") +
          (n.battery != null ? row("Battery", `${Math.round(n.battery)}%${n.voltage != null ? ` · ${n.voltage.toFixed(2)} V` : ""}`) : n.voltage != null ? row("Voltage", `${n.voltage.toFixed(2)} V`) : "") +
          (n.chan_util != null ? row("Channel util", `${n.chan_util.toFixed(1)}%`) : "") +
          row("Packets / rx", `${n.total_packet_count.toLocaleString()} / ${n.total_reception_count.toLocaleString()}`) +
          row("Position", `${n.latitude.toFixed(4)}, ${n.longitude.toFixed(4)}${n.altitude_m != null ? ` · ${Math.round(n.altitude_m)} m` : ""}`) +
          row("Last heard", ageStr(n.last_seen_at)) +
          (n.first_seen_at ? row("First seen", ageStr(n.first_seen_at)) : "") +
          `</div>` + heardHtml(n.heard_by, popFaint, popText) +
          (canClaim ? `<button data-claim="${n.node_id}" style="margin-top:8px;width:100%;padding:5px 8px;border-radius:6px;border:1px solid #3f9e63;background:#3f9e63;color:#0b0b0a;font-weight:600;cursor:pointer;font-size:12px">Claim this node</button>` : "") +
          `</div>`;
        const claimInfo = { id: n.node_id, name, lat: n.latitude, lng: n.longitude, role: n.role };
        elm.addEventListener("mouseenter", () => showPopup(c, html, canClaim ? claimInfo : undefined));
        elm.addEventListener("mouseleave", scheduleClose);
        elm.addEventListener("click", () => router.push(`/nodes/${n.node_id}`));
        markers.push(new maplibregl.Marker({ element: elm, anchor: "center" }).setLngLat(c).addTo(map));
      }

      // Estimated (non-GPS) nodes: distinct dashed marker at the estimate centre.
      if (showMeshtastic) for (const n of estimated) {
        const c: [number, number] = [n.longitude, n.latitude];
        const name = n.long_name ?? n.short_name ?? formatNodeId(n.node_id);
        const labelName = shortNames ? (n.short_name ?? n.long_name ?? formatNodeId(n.node_id)) : name;
        const elm = buildNodeElement({ name: labelName, role: n.role, isGateway: !!n.is_gateway, dark, showLabel: labels, estimated: true });
        const radiusKm = (n.confidence_radius_m ?? 0) / 1000;
        const html =
          `<div style="font:12px 'Segoe UI',system-ui;min-width:210px;background:${popBg};color:${popText};` +
          `border:1px solid ${est};border-radius:8px;padding:9px 11px;box-shadow:0 4px 14px rgba(0,0,0,.5)">` +
          `<div style="font-weight:700;font-size:11px;letter-spacing:.06em;color:${est}">ESTIMATED POSITION</div>` +
          `<div style="font-weight:700;font-size:13px;margin-top:2px">${esc(name)}</div>` +
          `<div style="color:${popFaint};font-family:monospace;font-size:11px;margin-bottom:6px">${formatNodeId(n.node_id)}</div>` +
          `<div style="display:grid;gap:2px">` +
          row("Role", esc(n.role ?? "unknown")) +
          row("Method", TIER_LABEL[n.method_tier ?? 0] ?? "unknown") +
          row("From", `${n.est_receiver_count ?? 0} receiver${n.est_receiver_count === 1 ? "" : "s"}`) +
          row("Confidence", `± ${radiusKm >= 1 ? radiusKm.toFixed(1) + " km" : Math.round(n.confidence_radius_m ?? 0) + " m"}`) +
          (n.possibly_mobile ? row("Note", "possibly mobile (radius widened)") : "") +
          row("Estimated", ageStr(n.estimate_computed_at)) +
          `</div>` + heardHtml(n.heard_by, popFaint, popText) +
          `<div style="color:${popFaint};margin-top:5px;font-size:11px">Inferred from RSSI, not GPS. Real position replaces this.</div></div>`;
        elm.addEventListener("mouseenter", () => showPopup(c, html));
        elm.addEventListener("mouseleave", scheduleClose);
        elm.addEventListener("click", () => router.push(`/nodes/${n.node_id}`));
        markers.push(new maplibregl.Marker({ element: elm, anchor: "center" }).setLngLat(c).addTo(map));
      }

    });

    return () => {
      for (const m of markers) m.remove();
      map.remove();
    };
  }, [nodes, links, tile, router, dark, labels, shortNames, showEst, showAccuracy, rfOnly, ageIdx, newIdx, hopIdx, nodeType, model, linkTypes, canClaim, comparison, showCompare, meshcoreNodes, showMeshCore, showMeshtastic, mcSourceOff]);

  const ctl = (active: boolean) => cn("rounded-md border px-3 py-1 text-[12px] font-medium shadow",
    dark ? "border-line-strong bg-surface text-ink" : "border-neutral-300 bg-white text-neutral-900", !active && "opacity-70");
  const sel = "h-8 rounded-md border border-line bg-raised px-2 text-[12px] text-ink";
  const setAge = (i: number) => setAgeIdx(i);
  const setNew = (i: number) => { setNewIdx(i); try { localStorage.setItem("hopwatch_map_newnodes", String(i)); } catch { /* ignore */ } };
  const setHops = (i: number) => { setHopIdx(i); try { localStorage.setItem("hopwatch_map_maxhops", String(i)); } catch { /* ignore */ } };
  const layerToggles = [
    // Network master toggles come first so a viewer can hide an entire mesh (Meshtastic or
    // MeshCore) in one click; per-source MeshCore filters appear below.
    { key: "mt", label: `Meshtastic (${nodes.length})`, checked: showMeshtastic,
      onChange: (v: boolean) => { setShowMeshtastic(v); persist("hopwatch_map_show_meshtastic", v); } },
    { key: "names", label: "Node names", checked: labels, onChange: (v: boolean) => { setLabels(v); persist("hopwatch_map_labels", v); } },
    { key: "shortnames", label: "Short names", checked: shortNames, onChange: (v: boolean) => { setShortNames(v); persist("hopwatch_map_shortnames", v); } },
    { key: "ld", label: "Direct links", checked: linkTypes.direct, onChange: (v: boolean) => setLink("direct", v) },
    { key: "lr", label: "Relayed links", checked: linkTypes.relayed, onChange: (v: boolean) => setLink("relayed", v) },
    { key: "ln", label: "Neighbor links", checked: linkTypes.neighbor, onChange: (v: boolean) => setLink("neighbor", v) },
    { key: "est", label: "Estimated positions", checked: showEst, onChange: (v: boolean) => { setShowEst(v); persist("hopwatch_map_estimated", v); } },
    { key: "acc", label: "Accuracy regions", checked: showAccuracy, onChange: (v: boolean) => { setShowAccuracy(v); persist("hopwatch_map_accuracy", v); } },
    { key: "rf", label: "RF-heard only", checked: rfOnly, onChange: (v: boolean) => { setRfOnly(v); persist("hopwatch_map_rfonly", v); } },
    // Terrain-vs-measured overlay: only offered to viewers whose role grants the link-budget module,
    // since it exposes terrain-derived data.
    ...(canCompare ? [{ key: "cmp", label: "Terrain vs measured", checked: showCompare, onChange: (v: boolean) => { setShowCompare(v); persist("hopwatch_map_compare", v); } }] : []),
    // MeshCore layer: master on/off, plus one toggle per source (local / chimesh / okimesh / ...).
    // Only offered when the server actually supplied MeshCore nodes, so a Meshtastic-only install
    // (meshcore.enabled=false) sees no extra chrome.
    ...(meshcoreNodes.length > 0 ? [{ key: "mc", label: `MeshCore (${meshcoreNodes.length})`, checked: showMeshCore, onChange: (v: boolean) => { setShowMeshCore(v); persist("hopwatch_map_show_meshcore", v); } }] : []),
    ...(meshcoreNodes.length > 0 && showMeshCore && mcSources.length > 1
      ? mcSources.map((s) => ({
          key: `mcs-${s.id}`,
          label: `  MeshCore: ${s.id} (${s.count})`,
          checked: sourceOn(s.id),
          onChange: () => toggleSource(s.id),
        }))
      : []),
  ];

  function applyFilter(next: Filter) {
    // Use an explicit "all" sentinel so a chosen "all brokers" overrides any saved default
    // (an absent param would otherwise re-apply the user's default filter).
    const params = new URLSearchParams();
    params.set("broker", next.broker ?? "all");
    params.set("channel", next.channelId ?? "all");
    if (model) params.set("model", model); // keep the model filter across broker/channel changes
    router.push(`/map?${params}`);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => { const n = !dark; setDark(n); persist("hopwatch_map_dark", n); }} className={ctl(true)}>{dark ? "Dark map" : "Light map"}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select className={sel} value={nodeType} onChange={(e) => { setNodeType(e.target.value); try { localStorage.setItem("hopwatch_map_type", e.target.value); } catch { /* ignore */ } }}>
          {NODE_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
        <select className={sel} value={model} onChange={(e) => { setModel(e.target.value); writeModelParam(e.target.value); }} aria-label="Hardware model">
          <option value="">all models</option>
          {model && !models.some((o) => o.value === model) && <option value={model}>{model} (0)</option>}
          {models.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select className={sel} value={filter.broker ?? ""} onChange={(e) => applyFilter({ ...filter, broker: e.target.value || undefined })}>
          <option value="">all brokers</option>
          {brokers.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <select className={sel} value={filter.channelId ?? ""} onChange={(e) => applyFilter({ ...filter, channelId: e.target.value || undefined })}>
          <option value="">all channels</option>
          {channels.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <MapLayersPanel toggles={layerToggles} maxAge={{ steps: AGE_STEPS, index: ageIdx, onChange: setAge }} maxHops={{ steps: HOP_STEPS, index: hopIdx, onChange: setHops }} newFilter={{ steps: NEW_STEPS, index: newIdx, onChange: setNew }} />
      <MapLegend showEstimated showCompare={canCompare && showCompare} />
      <div ref={ref} className="h-[70vh] w-full overflow-hidden rounded-xl border border-line" />
    </div>
  );
}
