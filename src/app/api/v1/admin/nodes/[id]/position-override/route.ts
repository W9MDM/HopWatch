import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../../../auth/guard.ts";
import { validatePin } from "../../../../../../../lib/positionoverride.ts";
import { clearPositionOverride, getPositionOverride, setPositionOverride } from "../../../../../../../db/positionoverride.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin-pinned node position (migration 0067). POST pins the node at the given coordinates on
// every map and analytic; ingest stops moving it but keeps recording what the radio reports.
// DELETE removes the pin and restores the radio's latest reported position.
function nodeIdOf(id: string): number | null {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : null;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const nodeId = nodeIdOf((await ctx.params).id);
  if (!nodeId) return NextResponse.json({ error: "invalid node id" }, { status: 400 });
  return NextResponse.json({ override: await getPositionOverride(nodeId) });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const nodeId = nodeIdOf((await ctx.params).id);
  if (!nodeId) return NextResponse.json({ error: "invalid node id" }, { status: 400 });
  const v = validatePin(await req.json().catch(() => ({})));
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  await setPositionOverride(nodeId, v.pin, guard.session.sub);
  return NextResponse.json({ ok: true, override: await getPositionOverride(nodeId) });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const nodeId = nodeIdOf((await ctx.params).id);
  if (!nodeId) return NextResponse.json({ error: "invalid node id" }, { status: 400 });
  const cleared = await clearPositionOverride(nodeId);
  return NextResponse.json({ ok: true, cleared });
}
