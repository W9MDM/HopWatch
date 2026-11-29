"use client";

import Link from "next/link";
import { useState } from "react";

export interface GithubTrafficInit { enabled: boolean; repo: string; default_repo: string; has_token: boolean }

const inp = "h-9 w-full rounded-md border border-line bg-raised px-3 text-[13px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none";

// Admin panel for analytics.github_traffic. The token is write-only: blank keeps the stored,
// encrypted one (Rule 6). The worker snapshots on its slow loop; "Test token" writes nothing.
export function GithubTrafficManager({ initial }: { initial: GithubTrafficInit }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [repo, setRepo] = useState(initial.repo);
  const [token, setToken] = useState("");
  const [hasToken, setHasToken] = useState(initial.has_token);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function post(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(true); setMsg(null); setErr(null);
    const res = await fetch("/api/v1/admin/github-traffic", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    setBusy(false);
    if (!res.ok) { setErr(String(d.error ?? "request failed")); return null; }
    return d;
  }

  async function save(clear = false) {
    const d = await post({ enabled, repo, token, clear_token: clear });
    if (!d) return;
    if (clear) setHasToken(false); else if (token) setHasToken(true);
    setToken("");
    setMsg("Saved. The worker snapshots GitHub stats on its next slow tick (within 30 minutes).");
  }

  async function test() {
    const d = await post({ action: "test" });
    if (d) setMsg(`Token works for ${d.repo}: ${d.clones_14d} clones from ${d.cloners_14d} unique cloners in the last 14 days.`);
  }

  return (
    <section className="card space-y-4">
      <h2 className="eyebrow"><span className="eyebrow-bar" />GitHub repo stats</h2>
      <p className="text-[12px] text-ink-faint">
        GitHub keeps only 14 days of clone and view counts. When enabled, the worker copies them every few hours,
        along with release download counts, referrers and stars, so the history is kept. Needs a GitHub token with
        push access to the repo (a fine-grained token with read-only Administration permission is enough). The token
        is encrypted at rest and never shown again. See the numbers on <Link className="text-accent hover:underline" href="/admin/github">GitHub stats</Link>.
      </p>
      {err && <p className="text-xs text-accent-strong">{err}</p>}
      {msg && <p className="text-xs text-ok">{msg}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block stat-label">Repository (owner/name)</span>
          <input className={inp} value={repo} placeholder={initial.default_repo} onChange={(e) => setRepo(e.target.value)} />
          <p className="text-[11px] text-ink-faint">Blank uses the update-check repo ({initial.default_repo}).</p>
        </label>
        <label className="space-y-1">
          <span className="block stat-label">Token {hasToken && <span className="text-ok">(stored)</span>}</span>
          <input className={inp} type="password" autoComplete="off" value={token}
            placeholder={hasToken ? "leave blank to keep the stored token" : "github_pat_..."} onChange={(e) => setToken(e.target.value)} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-[13px] text-ink">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Snapshot GitHub repo stats
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary h-9 px-4 text-[13px]" disabled={busy} onClick={() => save(false)}>Save</button>
        <button className="btn h-9 px-4 text-[13px]" disabled={busy || !hasToken} onClick={test}>Test token</button>
        {hasToken && <button className="btn h-9 px-4 text-[13px]" disabled={busy} onClick={() => save(true)}>Remove token</button>}
      </div>
    </section>
  );
}
