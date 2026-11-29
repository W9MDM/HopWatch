import { query } from "./client.ts";
import type { TrafficDay } from "../lib/ghtraffic.ts";

// Read side of GitHub repo stats (/admin/github). Written by src/worker/ghtraffic.ts.

export async function trafficDays(repo: string, days = 120): Promise<TrafficDay[]> {
  const rows = await query<TrafficDay>(
    `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, clones, clone_uniques, views, view_uniques
       FROM github_traffic_daily WHERE repo = ? AND day >= UTC_DATE() - INTERVAL ? DAY ORDER BY day`,
    [repo, Math.min(Math.max(1, days), 3650)],
  );
  return rows.map((r) => ({ day: String(r.day), clones: Number(r.clones), clone_uniques: Number(r.clone_uniques), views: Number(r.views), view_uniques: Number(r.view_uniques) }));
}

export async function trafficSince(repo: string): Promise<{ first: string | null; clones: number; views: number; updated_at: string | null }> {
  const [r] = await query<{ first: string | null; clones: number | null; views: number | null; updated_at: string | null }>(
    `SELECT DATE_FORMAT(MIN(day), '%Y-%m-%d') AS first, SUM(clones) AS clones, SUM(views) AS views, MAX(updated_at) AS updated_at
       FROM github_traffic_daily WHERE repo = ?`,
    [repo],
  );
  return { first: r?.first ?? null, clones: Number(r?.clones ?? 0), views: Number(r?.views ?? 0), updated_at: r?.updated_at ? String(r.updated_at) : null };
}

export async function latestRepoCounters(repo: string): Promise<{ day: string; stars: number; forks: number; watchers: number; open_issues: number } | null> {
  const [r] = await query<{ day: string; stars: number; forks: number; watchers: number; open_issues: number }>(
    `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, stars, forks, watchers, open_issues FROM github_repo_daily WHERE repo = ? ORDER BY day DESC LIMIT 1`,
    [repo],
  );
  return r ? { day: String(r.day), stars: Number(r.stars), forks: Number(r.forks), watchers: Number(r.watchers), open_issues: Number(r.open_issues) } : null;
}

/** Release assets as of the latest capture day, with the change over the previous 7 days. */
export async function releaseDownloads(repo: string): Promise<{ tag: string; asset: string; downloads: number; week: number }[]> {
  const rows = await query<{ tag: string; asset: string; downloads: number; prior: number | null }>(
    `SELECT a.tag, a.asset, a.downloads,
            (SELECT b.downloads FROM github_release_asset_daily b
              WHERE b.repo = a.repo AND b.asset = a.asset AND b.day <= a.day - INTERVAL 7 DAY
              ORDER BY b.day DESC LIMIT 1) AS prior
       FROM github_release_asset_daily a
      WHERE a.repo = ? AND a.day = (SELECT MAX(day) FROM github_release_asset_daily WHERE repo = ?)
      ORDER BY a.tag DESC, a.asset`,
    [repo, repo],
  );
  return rows.map((r) => ({ tag: r.tag, asset: r.asset, downloads: Number(r.downloads), week: r.prior == null ? Number(r.downloads) : Number(r.downloads) - Number(r.prior) }));
}

export async function latestReferrers(repo: string): Promise<{ referrer: string; views: number; uniques: number }[]> {
  const rows = await query<{ referrer: string; views: number; uniques: number }>(
    `SELECT referrer, views, uniques FROM github_referrer_daily
      WHERE repo = ? AND day = (SELECT MAX(day) FROM github_referrer_daily WHERE repo = ?) ORDER BY views DESC`,
    [repo, repo],
  );
  return rows.map((r) => ({ referrer: r.referrer, views: Number(r.views), uniques: Number(r.uniques) }));
}
