import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../auth/guard.ts";
import { effectiveConfig, saveOverrides } from "../../../../../db/appsettings.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Site popup (server.ui.popup). GET effectiveConfig -> POST saveOverrides, admin only.
export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const cfg = await effectiveConfig();
  return NextResponse.json(cfg.server.ui.popup);
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  const until = String(b.until ?? "").trim();
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) {
    return NextResponse.json({ error: "last day must be YYYY-MM-DD or blank" }, { status: 400 });
  }
  const body = String(b.body ?? "");
  if (body.length > 20_000) return NextResponse.json({ error: "popup body too long (max 20000 characters)" }, { status: 400 });
  const popup = {
    enabled: !!b.enabled,
    id: String(b.id ?? "").trim().replace(/[^\w.-]/g, "-").slice(0, 64),
    title: String(b.title ?? "").trim().slice(0, 120),
    until,
    body,
  };
  try {
    await saveOverrides({ server: { ui: { popup } } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
