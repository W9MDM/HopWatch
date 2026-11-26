import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../../auth/guard.ts";
import { effectiveConfig } from "../../../../../../db/appsettings.ts";
import { query } from "../../../../../../db/client.ts";
import { announceMeshcoreNow } from "../../../../../../worker/announce.ts";
import { identityPubkeyHex, regenerateIdentity } from "../../../../../../meshcore/identity.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// MeshCore Phase 3 admin controls: inspect the announce identity, regenerate it, trigger a
// one-shot announce, and read the audit log. The announce still respects armed/dry_run from
// meshcore.announce.* (POST this route cannot bypass the arm gate), so hitting /test from the
// admin UI when the system is disarmed only logs a dry_run row.
interface LogRow { sent_at: string; broker_url: string; topic: string; packet_bytes: number; dry_run: number; outcome: string; error_message: string | null }

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const identity = await identityPubkeyHex();
  const log = await query<LogRow>(
    `SELECT sent_at, broker_url, topic, packet_bytes, dry_run, outcome, error_message
       FROM mc_announce_log ORDER BY id DESC LIMIT 25`,
  );
  return NextResponse.json({ identity, log });
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const b = (await req.json().catch(() => ({}))) as { action?: string };
  if (b.action === "regenerate") {
    const id = await regenerateIdentity();
    return NextResponse.json({ ok: true, pubkey: id.pubkey.toString("hex") });
  }
  if (b.action === "test") {
    const cfg = await effectiveConfig();
    const r = await announceMeshcoreNow(cfg);
    return NextResponse.json({ ok: r.outcome !== "error", ...r });
  }
  return NextResponse.json({ error: "unknown action (expected regenerate|test)" }, { status: 400 });
}
