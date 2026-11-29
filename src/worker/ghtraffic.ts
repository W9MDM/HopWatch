import { query } from "../db/client.ts";
import { toMysqlUtc } from "../lib/time.ts";
import type { HopWatchConfig } from "../config/schema.ts";
import { mergeTraffic, normalizeRepo, referrers, releaseAssets } from "../lib/ghtraffic.ts";

// GitHub repo-stats snapshot (slow loop). GitHub keeps only 14 days of traffic, so this copies
// clones/views per day, release-asset download counts, referrers and stars into github_* tables
// (migration 0075). Off unless analytics.github_traffic.enabled and a token is set. The token is
// decrypted by effectiveConfig and only ever sent to api.github.com; it is never logged.

const MIN_INTERVAL_MS = 3 * 60 * 60_000; // GitHub updates traffic a few times a day at most
let lastRunAt = 0;

async function gh(path: string, token: string): Promise<unknown> {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "HopWatch", "x-github-api-version": "2022-11-28" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const msg = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "";
    throw new Error(`GitHub ${path.split("?")[0]} returned ${res.status}${msg ? `: ${msg.slice(0, 120)}` : ""}`);
  }
  return res.json();
}

/** Returns the number of traffic days written, or null when skipped (disabled, throttled, no token). */
export async function snapshotGithubTraffic(cfg: HopWatchConfig, force = false): Promise<number | null> {
  const g = cfg.analytics.github_traffic;
  if (!g.enabled || !g.token) return null;
  if (!force && Date.now() - lastRunAt < MIN_INTERVAL_MS) return null;
  const repo = normalizeRepo(g.repo || cfg.server.updates.github_repo);
  if (!repo) throw new Error("analytics.github_traffic: repo is not owner/name");
  lastRunAt = Date.now();

  const base = `/repos/${repo}`;
  const [meta, clones, views, refs, releases] = await Promise.all([
    gh(base, g.token),
    gh(`${base}/traffic/clones?per=day`, g.token),
    gh(`${base}/traffic/views?per=day`, g.token),
    gh(`${base}/traffic/popular/referrers`, g.token),
    gh(`${base}/releases?per_page=100`, g.token),
  ]);

  const now = new Date();
  const nowSql = toMysqlUtc(now);
  const today = nowSql.slice(0, 10);
  const days = mergeTraffic(clones, views);

  for (const d of days) {
    await query(
      `INSERT INTO github_traffic_daily (repo, day, clones, clone_uniques, views, view_uniques, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE clones = VALUES(clones), clone_uniques = VALUES(clone_uniques),
         views = VALUES(views), view_uniques = VALUES(view_uniques), updated_at = VALUES(updated_at)`,
      [repo, d.day, d.clones, d.clone_uniques, d.views, d.view_uniques, nowSql],
    );
  }

  const m = (meta ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));
  await query(
    `INSERT INTO github_repo_daily (repo, day, stars, forks, watchers, open_issues, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE stars = VALUES(stars), forks = VALUES(forks), watchers = VALUES(watchers),
       open_issues = VALUES(open_issues), updated_at = VALUES(updated_at)`,
    [repo, today, num(m.stargazers_count), num(m.forks_count), num(m.subscribers_count), num(m.open_issues_count), nowSql],
  );

  for (const a of releaseAssets(releases)) {
    await query(
      `INSERT INTO github_release_asset_daily (repo, day, tag, asset, downloads, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE tag = VALUES(tag), downloads = VALUES(downloads), updated_at = VALUES(updated_at)`,
      [repo, today, a.tag, a.asset, a.downloads, nowSql],
    );
  }

  await query(`DELETE FROM github_referrer_daily WHERE repo = ? AND day = ?`, [repo, today]);
  for (const r of referrers(refs)) {
    await query(
      `INSERT INTO github_referrer_daily (repo, day, referrer, views, uniques, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [repo, today, r.referrer, r.views, r.uniques, nowSql],
    );
  }
  return days.length;
}
