"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { parseLatLon } from "../lib/positionoverride.ts";

export interface NodePin {
  latitude: number; longitude: number; altitude_m: number | null; note: string | null;
  set_by: string; set_at: string;
  reported_latitude: number | null; reported_longitude: number | null; reported_source: string | null; reported_at: string | null;
}

// Admin controls on the node page: ignore all traffic (mute), ignore location (hide a bad GPS
// fix from the maps), pin the location (override what the radio reports), and the RF profile.
// Shown only to admins.
export function NodeAdminControls({ nodeId, muted, positionIgnored, rfHeightM, rfEirpDbm, rfAntennaDbi, pin }: {
  nodeId: number; muted: boolean; positionIgnored: boolean; rfHeightM: number | null; rfEirpDbm: number | null; rfAntennaDbi: number | null;
  pin: NodePin | null;
}) {
  const router = useRouter();
  const [coords, setCoords] = useState(pin ? `${pin.latitude}, ${pin.longitude}` : "");
  const [pinAlt, setPinAlt] = useState(pin?.altitude_m == null ? "" : String(pin.altitude_m));
  const [pinNote, setPinNote] = useState(pin?.note ?? "");
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [isMuted, setMuted] = useState(muted);
  const [ignored, setIgnored] = useState(positionIgnored);
  const [height, setHeight] = useState(rfHeightM == null ? "" : String(rfHeightM));
  const [eirp, setEirp] = useState(rfEirpDbm == null ? "" : String(rfEirpDbm));
  const [antenna, setAntenna] = useState(rfAntennaDbi == null ? "" : String(rfAntennaDbi));
  const [rfNote, setRfNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveRf() {
    setBusy(true); setError(null); setRfNote(null);
    try {
      const r = await fetch(`/api/v1/admin/nodes/${nodeId}/rf-profile`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ height_m: height === "" ? null : Number(height), eirp_dbm: eirp === "" ? null : Number(eirp), antenna_dbi: antenna === "" ? null : Number(antenna) }),
      });
      if (r.ok) setRfNote("Saved. Predicted coverage updates on the coverage map.");
      else setError((await r.json().catch(() => ({}))).error ?? "failed");
    } finally { setBusy(false); }
  }

  async function toggleMute() {
    setBusy(true); setError(null);
    try {
      const r = isMuted
        ? await fetch(`/api/v1/admin/mute-list?node_id=${nodeId}`, { method: "DELETE" })
        : await fetch(`/api/v1/admin/mute-list`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ node_id: nodeId, reason: "muted from node page" }) });
      if (r.ok) setMuted(!isMuted);
      else setError((await r.json().catch(() => ({}))).error ?? "failed");
    } finally { setBusy(false); }
  }

  async function savePin() {
    setError(null); setPinMsg(null);
    const ll = parseLatLon(coords);
    if (!ll) { setError("Enter coordinates as: latitude, longitude"); return; }
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/admin/nodes/${nodeId}/position-override`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...ll, altitude_m: pinAlt === "" ? null : Number(pinAlt), note: pinNote }),
      });
      if (r.ok) { setPinMsg("Pinned. Every map now uses this position."); router.refresh(); }
      else setError((await r.json().catch(() => ({}))).error ?? "failed");
    } finally { setBusy(false); }
  }

  async function clearPin() {
    setError(null); setPinMsg(null); setBusy(true);
    try {
      const r = await fetch(`/api/v1/admin/nodes/${nodeId}/position-override`, { method: "DELETE" });
      if (r.ok) { setPinMsg("Pin removed. Back to the radio's reported position."); setCoords(""); setPinAlt(""); setPinNote(""); router.refresh(); }
      else setError((await r.json().catch(() => ({}))).error ?? "failed");
    } finally { setBusy(false); }
  }

  async function toggleIgnore() {
    setBusy(true); setError(null);
    try {
      const r = await fetch(`/api/v1/admin/nodes/${nodeId}/ignore-position`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ignored: !ignored }),
      });
      if (r.ok) setIgnored(!ignored);
      else setError((await r.json().catch(() => ({}))).error ?? "failed");
    } finally { setBusy(false); }
  }

  return (
    <div className="card flex flex-wrap items-center gap-3">
      <span className="eyebrow"><span className="eyebrow-bar" />Admin</span>
      <button className={`btn h-8 px-3 text-[12px] ${isMuted ? "btn-primary" : "btn-outline"}`} disabled={busy} onClick={toggleMute}>
        {isMuted ? "Unmute (ignoring all traffic)" : "Ignore all traffic (mute)"}
      </button>
      <button className={`btn h-8 px-3 text-[12px] ${ignored ? "btn-primary" : "btn-outline"}`} disabled={busy} onClick={toggleIgnore}>
        {ignored ? "Location ignored (restore)" : "Ignore location (bad GPS)"}
      </button>
      {ignored && <span className="text-[11px] text-ink-faint">hidden from all maps</span>}
      <div className="flex w-full flex-wrap items-end gap-3 border-t border-line pt-3">
        <span className="stat-label w-full">Pinned location (overrides what the radio reports)</span>
        <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Latitude, longitude</span>
          <input value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="41.569866, -87.403363"
            className="h-8 w-64 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
        </label>
        <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Altitude (m MSL)</span>
          <input type="number" value={pinAlt} onChange={(e) => setPinAlt(e.target.value)} placeholder="keep reported"
            className="h-8 w-28 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
        </label>
        <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Note</span>
          <input value={pinNote} maxLength={200} onChange={(e) => setPinNote(e.target.value)} placeholder="why it is pinned"
            className="h-8 w-56 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
        </label>
        <button className="btn btn-outline h-8 px-3 text-[12px]" disabled={busy} onClick={savePin}>{pin ? "Update pin" : "Pin location"}</button>
        {pin && <button className="btn btn-outline h-8 px-3 text-[12px]" disabled={busy} onClick={clearPin}>Remove pin</button>}
        <span className="w-full text-[11px] text-ink-faint">
          {pin
            ? <>Pinned by {pin.set_by}, {pin.set_at}{pin.note ? ` (${pin.note})` : ""}. Radio last reported {pin.reported_latitude != null && pin.reported_longitude != null
                ? <>{pin.reported_latitude.toFixed(5)}, {pin.reported_longitude.toFixed(5)} via {pin.reported_source === "map_report" ? "map report" : "position packet"}{pin.reported_at ? `, ${pin.reported_at}` : ""}</>
                : "no position"}. Removing the pin restores that.</>
            : "Paste coordinates straight from Google Maps. The radio's own reports are still recorded but no longer move the node."}
        </span>
        {pinMsg && <span className="text-[12px] text-ok">{pinMsg}</span>}
      </div>
      <div className="flex w-full flex-wrap items-end gap-3 border-t border-line pt-3">
        <span className="stat-label w-full">RF profile (predicted coverage)</span>
        <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Antenna height (m AGL)</span>
          <input type="number" value={height} onChange={(e) => setHeight(e.target.value)} placeholder="from altitude"
            className="h-8 w-32 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
        </label>
        <label className="space-y-1"><span className="block text-[11px] text-ink-faint">Antenna gain (dBi)</span>
          <input type="number" step="0.1" value={antenna} onChange={(e) => setAntenna(e.target.value)} placeholder="default"
            className="h-8 w-24 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
        </label>
        <label className="space-y-1"><span className="block text-[11px] text-ink-faint">EIRP (dBm)</span>
          <input type="number" value={eirp} onChange={(e) => setEirp(e.target.value)} placeholder="from antenna"
            className="h-8 w-24 rounded-md border border-line bg-raised px-2 text-[13px] text-ink" />
        </label>
        <button className="btn btn-outline h-8 px-3 text-[12px]" disabled={busy} onClick={saveRf}>Save RF</button>
        <span className="text-[11px] text-ink-faint">blank = default. Set antenna gain to derive EIRP from it; an explicit EIRP overrides the gain.</span>
      </div>
      {rfNote && <span className="text-[12px] text-ok">{rfNote}</span>}
      {error && <span className="text-[12px] text-accent-strong">{error}</span>}
    </div>
  );
}
