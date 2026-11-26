import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../../../auth/guard.ts";
import { query } from "../../../../../../../db/client.ts";
import { normalizeModel } from "../../../../../../../lib/hwoverride.ts";
import { clearHwModelOverride, getHwModelOverride, setHwModelOverride } from "../../../../../../../db/hwoverride.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin hardware-model override (migration 0068). POST sets the model maps, filters and analytics
// show (e.g. STATION_G3 for meshtasticd on a Pi that reports PORTDUINO); ingest keeps recording the
// radio's own report. DELETE restores the reported model.
async function nodeIdOf(ctx: { params: Promise<{ id: string }> }): Promise<number | NextResponse> {
  const n = Number((await ctx.params).id);
  if (!Number.isInteger(n) || n <= 0 || n > 0xffffffff) return NextResponse.json({ error: "invalid node id" }, { status: 400 });
  const rows = await query<{ x: number }>(`SELECT 1 AS x FROM nodes WHERE node_id=?`, [n]);
  if (!rows[0]) return NextResponse.json({ error: "node not found" }, { status: 404 });
  return n;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const nodeId = await nodeIdOf(ctx);
  if (nodeId instanceof NextResponse) return nodeId;
  return NextResponse.json({ override: await getHwModelOverride(nodeId) });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const nodeId = await nodeIdOf(ctx);
  if (nodeId instanceof NextResponse) return nodeId;
  const body = (await req.json().catch(() => ({}))) as { model?: unknown };
  const model = normalizeModel(body.model);
  if (!model) return NextResponse.json({ error: "model must look like STATION_G3 (letters, digits, underscores)" }, { status: 400 });
  await setHwModelOverride(nodeId, model, guard.session.sub);
  return NextResponse.json({ ok: true, override: await getHwModelOverride(nodeId) });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const nodeId = await nodeIdOf(ctx);
  if (nodeId instanceof NextResponse) return nodeId;
  await clearHwModelOverride(nodeId);
  return NextResponse.json({ ok: true });
}
