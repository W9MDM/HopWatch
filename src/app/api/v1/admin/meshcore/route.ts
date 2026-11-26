import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../auth/guard.ts";
import { effectiveConfig, saveOverrides } from "../../../../../db/appsettings.ts";
import { query } from "../../../../../db/client.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// MeshCore subsystem settings (meshcore.*). See docs/meshcore.md. Phase 1b exposes the master
// switch, the CoreScope poll target, and the announce identity. The announce is still a planned
// Phase 3 TX path; this route only persists its config. Broker CRUD (mc_broker) lands with the
// native MQTT ingest in Phase 2 and has its own route.
export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const cfg = await effectiveConfig();
  const mc = (cfg as unknown as { meshcore?: Record<string, unknown> }).meshcore ?? {};
  const [cnt] = await query<{ c: number }>(`SELECT COUNT(*) c FROM mc_node`);
  return NextResponse.json({ meshcore: mc, node_count: Number(cnt?.c ?? 0) });
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const b = (await req.json().catch(() => null)) as { meshcore?: Record<string, unknown> } | null;
  if (!b?.meshcore) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  // Pass the whole meshcore block through saveOverrides. The Zod schema in src/config/schema.ts
  // is the source of truth for the shape; unknown keys are tolerated (deep-merged) but ignored at
  // consume time. No secrets live under meshcore.* at Phase 1b.
  try {
    await saveOverrides({ meshcore: b.meshcore });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
