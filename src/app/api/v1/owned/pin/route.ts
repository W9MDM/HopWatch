import { NextResponse, type NextRequest } from "next/server";
import { requireModule } from "../../../../../auth/rbac.ts";
import { requestActor } from "../../../../../auth/actor.ts";
import { canPinObservedNode } from "../../../../../db/ownednodes.ts";
import { validatePin } from "../../../../../lib/positionoverride.ts";
import { clearPositionOverride, getPositionOverride, setPositionOverride } from "../../../../../db/positionoverride.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Owner-set location pin for a claimed node (same pin as the admin one, migration 0067). The owner of
// the claimed record (or a member of its owning group, or an edit share) can move their node on every
// map, e.g. a fixed site whose radio has no GPS or reports a coarse fix. Admins can pin any node via
// /api/v1/admin/nodes/:id/position-override. set_by records the username either way.
// An owner may pin only once an admin has verified the claim (owned_node.owner_verified): claiming
// needs no proof of control, and a pin moves the node on every public map.
function numParam(req: NextRequest): number | null {
  const n = Number(new URL(req.url).searchParams.get("num_id"));
  return Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : null;
}

async function gate(req: NextRequest): Promise<{ num: number; username: string } | NextResponse> {
  const denied = await requireModule(req, "owned");
  if (denied) return denied;
  const actor = await requestActor(req);
  if (!actor) return NextResponse.json({ error: "sign in required" }, { status: 401 });
  const num = numParam(req);
  if (!num) return NextResponse.json({ error: "num_id required" }, { status: 400 });
  if (!(await canPinObservedNode(actor, num))) {
    return NextResponse.json({ error: "only the node's verified owner can move it; ask an admin to verify your ownership" }, { status: 403 });
  }
  return { num, username: actor.username };
}

export async function GET(req: NextRequest) {
  const g = await gate(req);
  if (g instanceof NextResponse) return g;
  return NextResponse.json({ override: await getPositionOverride(g.num) });
}

export async function POST(req: NextRequest) {
  const g = await gate(req);
  if (g instanceof NextResponse) return g;
  const v = validatePin(await req.json().catch(() => ({})));
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  await setPositionOverride(g.num, v.pin, g.username);
  return NextResponse.json({ ok: true, override: await getPositionOverride(g.num) });
}

export async function DELETE(req: NextRequest) {
  const g = await gate(req);
  if (g instanceof NextResponse) return g;
  return NextResponse.json({ ok: true, cleared: await clearPositionOverride(g.num) });
}
