"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { parseLatLon } from "../lib/positionoverride.ts";

export interface NodePin {
  latitude: number; longitude: number; altitude_m: number | null; note: string | null;
  set_by: string; set_at: string;
  reported_latitude: number | null; reported_longitude: number | null; reported_source: string | null; reported_at: string | null;
}

// Location pin editor (migration 0067), shared by the admin controls and the owner card on the node
// page. `endpoint` is the admin route (/api/v1/admin/nodes/:id/position-override) or the owner route
// (/api/v1/owned/pin?num_id=); both take the same body and return the same shape.
export function NodePinControls({ endpoint, pin }: { endpoint: string; pin: NodePin | null }) {
  const router = useRouter();
  const [coords, setCoords] = useState(pin ? `${pin.latitude}, ${pin.longitude}` : "");
  const [alt, setAlt] = useState(pin?.altitude_m == null ? "" : String(pin.altitude_m));
  const [note, setNote] = useState(pin?.note ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setError(null); setMsg(null);
    const ll = parseLatLon(coords);
    if (!ll) { setError("Enter coordinates as: latitude, longitude"); return; }
    setBusy(true);
    try {
      const r = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...ll, altitude_m: alt === "" ? null : Number(alt), note }),
      });
      if (r.ok) { setMsg("Pinned. Every map now uses this position."); router.refresh(); }
      else setError((await r.json().catch(() => ({}))).error ?? "failed");
    } finally { setBusy(false); }
  }

  async function clear() {
    setError(null); setMsg(null); setBusy(true);
    try {
      const r = await fetch(endpoint, { method: "DELETE" });
      if (r.ok) { setMsg("Pin removed. Back to the radio's reported position."); setCoords(""); setAlt(""); setNote(""); router.refresh(); }
      else setError((await r.json().catch(() => ({}))).error ?? "failed");
    } finally { setBusy(false); }
  }

  // Standing at the node: fill the box from the browser's location (needs HTTPS and permission).
  function fillFromHere() {
    setError(null); setMsg(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) { setError("This browser cannot share its location"); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => setCoords(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`),
      (e) => setError(e.code === e.PERMISSION_DENIED ? "Location permission denied" : "Could not get your location"),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  return (
    <div className="flex w-full flex-wrap items-end gap-3">
      <span className="stat-label w-full">Pinned location (overrides what the radio reports)</span>
      <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Latitude, longitude</span>
        <input value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="41.569866, -87.403363"
          className="h-8 w-64 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
      </label>
      <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Altitude (m MSL)</span>
        <input type="number" value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="keep reported"
          className="h-8 w-28 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
      </label>
      <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Note</span>
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="why it is pinned"
          className="h-8 w-56 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
      </label>
      <button className="btn btn-outline h-8 px-3 text-[12px]" disabled={busy} onClick={fillFromHere}>Use my location</button>
      <button className="btn btn-outline h-8 px-3 text-[12px]" disabled={busy} onClick={save}>{pin ? "Update pin" : "Pin location"}</button>
      {pin && <button className="btn btn-outline h-8 px-3 text-[12px]" disabled={busy} onClick={clear}>Remove pin</button>}
      <span className="w-full text-[11px] text-ink-faint">
        {pin
          ? <>Pinned by {pin.set_by}, {pin.set_at}{pin.note ? ` (${pin.note})` : ""}. Radio last reported {pin.reported_latitude != null && pin.reported_longitude != null
              ? <>{pin.reported_latitude.toFixed(5)}, {pin.reported_longitude.toFixed(5)} via {pin.reported_source === "map_report" ? "map report" : "position packet"}{pin.reported_at ? `, ${pin.reported_at}` : ""}</>
              : "no position"}. Removing the pin restores that.</>
          : "Paste coordinates straight from Google Maps, or stand at the node and use your location. The radio's own reports are still recorded but no longer move the node."}
      </span>
      {msg && <span className="text-[12px] text-ok">{msg}</span>}
      {error && <span className="text-[12px] text-accent-strong">{error}</span>}
    </div>
  );
}
