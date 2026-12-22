// Tiny in-process TTL cache for expensive read-only queries in the web tier. Each process keeps its
// own copy and nothing is shared between processes (Rule 5), so a value can be up to `ttlMs` stale.
// Concurrent callers for the same key share one in-flight promise, so a burst of page loads runs the
// query once. A rejected promise is dropped at once and never served from the cache.
const store = new Map<string, { at: number; p: Promise<unknown> }>();
const MAX_KEYS = 256;

export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>, now: number = Date.now()): Promise<T> {
  const hit = store.get(key);
  if (hit && now - hit.at < ttlMs) return hit.p as Promise<T>;
  const p = fn();
  store.delete(key); // re-insert at the end so eviction drops the oldest entries first
  store.set(key, { at: now, p });
  p.catch(() => { if (store.get(key)?.p === p) store.delete(key); });
  while (store.size > MAX_KEYS) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
  return p;
}

/** Test hook: forget everything. */
export function clearCached(): void { store.clear(); }
