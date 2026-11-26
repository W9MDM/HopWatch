import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../auth/guard.ts";
import { effectiveConfig, saveOverrides } from "../../../../../db/appsettings.ts";
import { query } from "../../../../../db/client.ts";
import { parseNodeId, formatNodeId } from "../../../../../meshtastic/types.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ingest.mute_nodes: node ids whose packets are dropped at the ingest door before any
// pipeline work. Stronger than the display mute (mute_list / nodes.mute_hidden), which only
// hides a node in default views. See docs/config.md.
export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const cfg = await effectiveConfig();
  const ids: number[] = cfg.ingest.mute_nodes ?? [];
  // Decorate each id with its last-known long_name so the admin can confirm which node they muted
  // without round-tripping to the nodes table in the browser.
  let names: { node_id: number; long_name: string | null; short_name: string | null }[] = [];
  if (ids.length > 0) {
    names = await query<{ node_id: number; long_name: string | null; short_name: string | null }>(
      `SELECT node_id, long_name, short_name FROM nodes WHERE node_id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
  }
  const byId = new Map(names.map((n) => [Number(n.node_id), n]));
  return NextResponse.json({
    nodes: ids.map((id) => ({
      node_id: id,
      hex: formatNodeId(id),
      long_name: byId.get(id)?.long_name ?? null,
      short_name: byId.get(id)?.short_name ?? null,
    })),
  });
}

// Replaces the whole list. Accepts node ids as numbers OR "!aabbccdd" strings. Invalid or zero
// ids are dropped. De-duplicated before save.
export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const b = (await req.json().catch(() => null)) as { nodes?: unknown } | null;
  if (!b) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  const raw = Array.isArray(b.nodes) ? b.nodes : [];
  const ids = Array.from(new Set(
    raw.map((v) => (typeof v === "string" || typeof v === "number" ? parseNodeId(v) : 0))
       .filter((n): n is number => typeof n === "number" && n > 0),
  ));
  try {
    await saveOverrides({ ingest: { mute_nodes: ids } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, count: ids.length });
}
