// Pure helpers for the GitHub repo-stats snapshot (src/worker/ghtraffic.ts). No I/O.

export interface TrafficDay { day: string; clones: number; clone_uniques: number; views: number; view_uniques: number }
export interface AssetCount { tag: string; asset: string; downloads: number }
export interface Referrer { referrer: string; views: number; uniques: number }

const n = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0; };

/** "owner/name" only; a github.com URL is reduced to it, anything else is rejected. */
export function normalizeRepo(s: string): string | null {
  const t = s.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(t) ? t : null;
}

/** GitHub timestamp ("2026-11-15T00:00:00Z") to a UTC date ("2026-11-15"), or null. */
export function utcDay(ts: unknown): string | null {
  return typeof ts === "string" && /^\d{4}-\d{2}-\d{2}T/.test(ts) ? ts.slice(0, 10) : null;
}

/** Merge the /traffic/clones and /traffic/views responses into one row per UTC day, oldest first. */
export function mergeTraffic(clones: unknown, views: unknown): TrafficDay[] {
  const byDay = new Map<string, TrafficDay>();
  const get = (day: string): TrafficDay => {
    let r = byDay.get(day);
    if (!r) { r = { day, clones: 0, clone_uniques: 0, views: 0, view_uniques: 0 }; byDay.set(day, r); }
    return r;
  };
  const list = (body: unknown, key: string): Record<string, unknown>[] => {
    const v = body && typeof body === "object" ? (body as Record<string, unknown>)[key] : null;
    return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
  };
  for (const o of list(clones, "clones")) {
    const d = utcDay(o.timestamp); if (!d) continue;
    const r = get(d); r.clones = n(o.count); r.clone_uniques = n(o.uniques);
  }
  for (const o of list(views, "views")) {
    const d = utcDay(o.timestamp); if (!d) continue;
    const r = get(d); r.views = n(o.count); r.view_uniques = n(o.uniques);
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Flatten the /releases list into one entry per asset (drafts skipped). */
export function releaseAssets(releases: unknown): AssetCount[] {
  const out: AssetCount[] = [];
  if (!Array.isArray(releases)) return out;
  for (const r of releases as Record<string, unknown>[]) {
    if (!r || r.draft === true || typeof r.tag_name !== "string") continue;
    const assets = Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : [];
    for (const a of assets) {
      if (!a || typeof a.name !== "string") continue;
      out.push({ tag: r.tag_name.slice(0, 100), asset: a.name.slice(0, 255), downloads: n(a.download_count) });
    }
  }
  return out;
}

/** /traffic/popular/referrers ("count" is views) to rows; blanks dropped. */
export function referrers(list: unknown): Referrer[] {
  if (!Array.isArray(list)) return [];
  return (list as Record<string, unknown>[])
    .filter((r) => r && typeof r.referrer === "string" && r.referrer !== "")
    .map((r) => ({ referrer: String(r.referrer).slice(0, 255), views: n(r.count), uniques: n(r.uniques) }));
}

/** Sum a set of daily rows (for the "since tracking began" tiles). */
export function totals(rows: TrafficDay[]): { clones: number; views: number; days: number } {
  return rows.reduce((a, r) => ({ clones: a.clones + r.clones, views: a.views + r.views, days: a.days + 1 }), { clones: 0, views: 0, days: 0 });
}
