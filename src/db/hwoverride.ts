import { query } from "./client.ts";
import { toMysqlUtc } from "../lib/time.ts";

// Admin hardware-model override (migration 0068). nodes.hw_model stays the effective value every
// reader uses; hw_model_reported keeps the radio's own report while an override is set.
//
// MySQL/MariaDB apply single-table UPDATE assignments left to right, each seeing the values set
// before it, so the column order below is load-bearing: capture the reported model from the OLD
// hw_model/hw_model_override before either is overwritten.

export interface HwModelOverride { model: string; reported: string | null; by: string | null; at: string | null }

export async function getHwModelOverride(nodeId: number): Promise<HwModelOverride | null> {
  const rows = await query<{ hw_model_override: string | null; hw_model_reported: string | null; hw_model_override_by: string | null; hw_model_override_at: string | null }>(
    `SELECT hw_model_override, hw_model_reported, hw_model_override_by, hw_model_override_at FROM nodes WHERE node_id=?`, [nodeId]);
  const r = rows[0];
  if (!r?.hw_model_override) return null;
  return { model: r.hw_model_override, reported: r.hw_model_reported, by: r.hw_model_override_by, at: r.hw_model_override_at };
}

export async function setHwModelOverride(nodeId: number, model: string, by: string): Promise<void> {
  await query(
    `UPDATE nodes SET
       hw_model_reported = IF(hw_model_override IS NULL, hw_model, hw_model_reported),
       hw_model_override = ?,
       hw_model = ?,
       hw_model_override_by = ?,
       hw_model_override_at = ?
     WHERE node_id = ?`,
    [model, model, by.slice(0, 64), toMysqlUtc(new Date()), nodeId],
  );
}

export async function clearHwModelOverride(nodeId: number): Promise<void> {
  await query(
    `UPDATE nodes SET
       hw_model = IF(hw_model_override IS NULL, hw_model, COALESCE(hw_model_reported, hw_model)),
       hw_model_override = NULL,
       hw_model_reported = NULL,
       hw_model_override_by = NULL,
       hw_model_override_at = NULL
     WHERE node_id = ?`,
    [nodeId],
  );
}
