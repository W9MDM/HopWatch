import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "../../../../../auth/guard.ts";
import { effectiveConfig, saveOverrides } from "../../../../../db/appsettings.ts";
import { normalizeRepo } from "../../../../../lib/ghtraffic.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GitHub repo stats settings (analytics.github_traffic). The token is a live credential, encrypted at
// rest (SECRET_PATHS) and never returned (has_token only, Rule 6). The worker does the snapshotting;
// "test" only checks that the stored token can read the repo's traffic, and writes nothing.
export async function GET(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const cfg = await effectiveConfig();
  const g = cfg.analytics.github_traffic;
  return NextResponse.json({ enabled: g.enabled, repo: g.repo, default_repo: cfg.server.updates.github_repo, has_token: !!g.token });
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin(req);
  if (guard instanceof NextResponse) return guard;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "invalid body" }, { status: 400 });

  if (body.action === "test") {
    const cfg = await effectiveConfig();
    const g = cfg.analytics.github_traffic;
    const repo = normalizeRepo(g.repo || cfg.server.updates.github_repo);
    if (!repo) return NextResponse.json({ error: "repo is not owner/name" }, { status: 400 });
    if (!g.token) return NextResponse.json({ error: "save a token first" }, { status: 400 });
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/traffic/clones`, {
        headers: { authorization: `Bearer ${g.token}`, accept: "application/vnd.github+json", "user-agent": "HopWatch" },
        signal: AbortSignal.timeout(10_000),
      });
      const d = (await res.json().catch(() => ({}))) as { count?: number; uniques?: number; message?: string };
      if (!res.ok) return NextResponse.json({ error: `GitHub returned ${res.status}${d.message ? `: ${d.message}` : ""}` }, { status: 502 });
      return NextResponse.json({ ok: true, repo, clones_14d: d.count ?? 0, cloners_14d: d.uniques ?? 0 });
    } catch (e) {
      return NextResponse.json({ error: `GitHub unreachable: ${(e as Error).message}` }, { status: 502 });
    }
  }

  const repoIn = String(body.repo ?? "").trim();
  const repo = repoIn === "" ? "" : normalizeRepo(repoIn);
  if (repo === null) return NextResponse.json({ error: "repo must be owner/name" }, { status: 400 });
  const github_traffic: Record<string, unknown> = { enabled: !!body.enabled, repo };
  // Blank token box keeps the stored (encrypted) one; a non-empty value replaces it; clear_token removes it.
  if (body.clear_token === true) github_traffic.token = "";
  else if (typeof body.token === "string" && body.token.trim() !== "") github_traffic.token = body.token.trim();

  try {
    await saveOverrides({ analytics: { github_traffic } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
