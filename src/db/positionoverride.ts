import { getPool, query } from "./client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import type { PinInput } from "../lib/positionoverride.ts";

// Admin-pinned node positions (db/migrations/0067). The pin is written into node_positions with
// source='override' so every existing reader uses it; ingest leaves such rows alone and records the
// radio's own reports into the override row's reported_* columns instead.

export interface PositionOverride {
  node_id: number; latitude: number; longitude: number; altitude_m: number | null; note: string | null;
  set_by: string; set_at: string;
  reported_latitude: number | null; reported_longitude: number | null; reported_altitude_m: number | null;
  reported_precision: number | null; reported_source: string | null; reported_at: string | null;
}

export async function getPositionOverride(nodeId: number): Promise<PositionOverride | null> {
  const rows = await query<PositionOverride>(`SELECT * FROM node_position_override WHERE node_id=?`, [nodeId]);
  return rows[0] ?? null;
}

// Pin a node. On the first pin, the radio's current reported position (if any) is copied into
// reported_* so clearing the pin can restore it. Re-pinning keeps the reported_* already tracked.
export async function setPositionOverride(nodeId: number, pin: PinInput, setBy: string): Promise<void> {
  const now = toMysqlUtc(new Date());
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [cur] = await conn.execute(
      `SELECT latitude, longitude, altitude_m, precision_bits, source, last_updated_at FROM node_positions WHERE node_id=? FOR UPDATE`,
      [nodeId],
    );
    const p = (cur as Array<{ latitude: number | null; longitude: number | null; altitude_m: number | null; precision_bits: number | null; source: string | null; last_updated_at: string | null }>)[0];
    const reported = p && p.source !== "override" ? p : null;
    await conn.execute(
      `INSERT INTO node_position_override
         (node_id, latitude, longitude, altitude_m, note, set_by, set_at,
          reported_latitude, reported_longitude, reported_altitude_m, reported_precision, reported_source, reported_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE latitude=VALUES(latitude), longitude=VALUES(longitude), altitude_m=VALUES(altitude_m),
         note=VALUES(note), set_by=VALUES(set_by), set_at=VALUES(set_at)`,
      [nodeId, pin.latitude, pin.longitude, pin.altitude_m, pin.note, setBy.slice(0, 64), now,
        reported?.latitude ?? null, reported?.longitude ?? null, reported?.altitude_m ?? null,
        reported?.precision_bits ?? null, reported?.source ?? null, reported?.last_updated_at ?? null],
    );
    // precision_bits NULL = exact. Altitude falls back to the radio's reported one when the admin
    // gives none, so terrain/height math keeps whatever it had.
    await conn.execute(
      `INSERT INTO node_positions (node_id, latitude, longitude, altitude_m, precision_bits, source, last_updated_at)
         VALUES (?,?,?,?,NULL,'override',?)
       ON DUPLICATE KEY UPDATE latitude=VALUES(latitude), longitude=VALUES(longitude),
         altitude_m=COALESCE(VALUES(altitude_m), altitude_m), precision_bits=NULL,
         source='override', last_updated_at=VALUES(last_updated_at)`,
      [nodeId, pin.latitude, pin.longitude, pin.altitude_m, now],
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

// Remove a pin and put back the radio's latest reported position. A node with no reported
// position at all loses its node_positions row (it reappears on its next report).
export async function clearPositionOverride(nodeId: number): Promise<boolean> {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(`SELECT * FROM node_position_override WHERE node_id=? FOR UPDATE`, [nodeId]);
    const o = (rows as PositionOverride[])[0];
    if (!o) { await conn.rollback(); return false; }
    if (o.reported_latitude != null && o.reported_longitude != null) {
      await conn.execute(
        `UPDATE node_positions SET latitude=?, longitude=?, altitude_m=?, precision_bits=?, source=?, last_updated_at=?
         WHERE node_id=? AND source='override'`,
        [o.reported_latitude, o.reported_longitude, o.reported_altitude_m, o.reported_precision, o.reported_source ?? "position", o.reported_at, nodeId],
      );
    } else {
      await conn.execute(`DELETE FROM node_positions WHERE node_id=? AND source='override'`, [nodeId]);
    }
    await conn.execute(`DELETE FROM node_position_override WHERE node_id=?`, [nodeId]);
    await conn.commit();
    return true;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}
