import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../../auth/guard.ts";
import { effectiveConfig, saveOverrides } from "../../../../../../db/appsettings.ts";
import { deleteRepeater, getRepeaterOverview, getRepeaterToken, listRepeaters, saveRepeater } from "../../../../../../db/mcrepeater.ts";
import { OpenHopError, normalizeBaseUrl, pollOpenHop } from "../../../../../../meshcore/openhop.ts";
import { repeaterSettings, repeaterSettingsOf } from "../../../../../../meshcore/repeatersettings.ts";
import { opsTargets } from "../../../../../../worker/opsalert.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Attached MeshCore repeaters (docs/meshcore.md). Admin only. The API token is write-only: it is
// encrypted on save and reported as has_token, never returned (Rule 6).
export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const cfg = await effectiveConfig();
  const [rows, live] = await Promise.all([listRepeaters(), getRepeaterOverview()]);
  const byId = new Map(live.map((r) => [r.id, r]));
  return NextResponse.json({
    settings: repeaterSettingsOf(cfg),
    alert_targets: opsTargets(cfg).length,
    repeaters: rows.map((r) => {
      const l = byId.get(r.id);
      return { ...r, state: l?.state ?? "unknown", last_ok_at: l?.last_ok_at ?? null, last_error: l?.last_error ?? null, node_name: l?.snapshot?.node_name ?? null };
    }),
  });
}

interface Body {
  action?: string; id?: string; name?: string; base_url?: string; token?: string; enabled?: boolean;
  settings?: Record<string, unknown>;
}

function slug(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "repeater";
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  return id;
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const b = (await req.json().catch(() => null)) as Body | null;
  if (!b || typeof b !== "object") return NextResponse.json({ error: "invalid body" }, { status: 400 });

  try {
    if (b.action === "settings") {
      const settings = repeaterSettings(b.settings);
      await saveOverrides({ meshcore: { repeaters: settings } });
      return NextResponse.json({ ok: true, settings });
    }
    if (b.action !== "test" && b.action !== "save") return NextResponse.json({ error: "action must be save, test or settings" }, { status: 400 });

    const baseUrl = normalizeBaseUrl(b.base_url ?? "");
    if (!baseUrl) return NextResponse.json({ error: "enter an address like http://100.64.0.10:8000, with nothing after the port" }, { status: 400 });
    const rows = await listRepeaters();
    const editing = b.id ? rows.find((r) => r.id === b.id) : undefined;
    if (b.id && !editing) return NextResponse.json({ error: "that repeater no longer exists" }, { status: 404 });

    let token = String(b.token ?? "").trim();
    if (!token) {
      // A stored token is only ever sent to the address it was entered for. Otherwise changing the
      // address would hand the old repeater's token to whatever is at the new one.
      const stored = editing ? await getRepeaterToken(editing.id) : null;
      if (!stored?.token) return NextResponse.json({ error: "enter the API token" }, { status: 400 });
      if (stored.base_url !== baseUrl) return NextResponse.json({ error: "the address changed, so enter the API token again" }, { status: 400 });
      token = stored.token;
    }
    if (token.length > 512 || /[^\x21-\x7e]/.test(token)) return NextResponse.json({ error: "that does not look like an API token" }, { status: 400 });

    if (b.action === "test") {
      try {
        const s = await pollOpenHop(baseUrl, token);
        return NextResponse.json({ ok: true, node_name: s.node_name, version: s.version, neighbors: s.neighbors.length, noise_floor_dbm: s.noise_floor_dbm });
      } catch (e) {
        return NextResponse.json({ error: e instanceof OpenHopError ? e.message : "test failed" }, { status: 502 });
      }
    }

    const name = String(b.name ?? "").trim().slice(0, 80);
    if (!name) return NextResponse.json({ error: "enter a name" }, { status: 400 });
    const id = editing?.id ?? slug(name, new Set(rows.map((r) => r.id)));
    await saveRepeater({ id, name, base_url: baseUrl, enabled: b.enabled !== false, token: b.token?.trim() ? token : null });
    return NextResponse.json({ ok: true, id });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  await deleteRepeater(id);
  return NextResponse.json({ ok: true, id });
}
