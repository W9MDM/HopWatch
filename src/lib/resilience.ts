// Pure graph analysis for mesh resilience (/graph/resilience). No DB access, unit-tested.
// The graph is undirected and unweighted: one vertex per node, one edge per zero-hop RF link
// (Rule 4: relayed receptions say nothing about who can hear whom, so they never form an edge).

export type Adj = Map<number, Set<number>>;

export function buildGraph(edges: [number, number][]): Adj {
  const adj: Adj = new Map();
  const add = (a: number, b: number) => {
    let s = adj.get(a);
    if (!s) { s = new Set(); adj.set(a, s); }
    s.add(b);
  };
  for (const [a, b] of edges) {
    if (!a || !b || a === b) continue;
    add(a, b);
    add(b, a);
  }
  return adj;
}

export function edgeCount(adj: Adj): number {
  let n = 0;
  for (const s of adj.values()) n += s.size;
  return n / 2;
}

/** Connected components, largest first. */
export function components(adj: Adj): number[][] {
  const seen = new Set<number>();
  const out: number[][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const comp: number[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const v = stack.pop()!;
      comp.push(v);
      for (const w of adj.get(v) ?? []) if (!seen.has(w)) { seen.add(w); stack.push(w); }
    }
    out.push(comp);
  }
  return out.sort((a, b) => b.length - a.length);
}

/**
 * Cut nodes (articulation points) and how many nodes each would strand: removing v splits its
 * component into pieces; the stranded count is everything except the biggest remaining piece.
 * Iterative Tarjan so a long chain of relays cannot overflow the stack.
 */
export function cutNodes(adj: Adj): Map<number, number> {
  const disc = new Map<number, number>();
  const low = new Map<number, number>();
  const size = new Map<number, number>();
  const out = new Map<number, number>();
  let t = 0;
  for (const root of adj.keys()) {
    if (disc.has(root)) continue;
    // First pass sizes the component so the "rest" piece can be computed per cut node.
    const compSize = (() => {
      const seen = new Set([root]); const st = [root];
      while (st.length) { const v = st.pop()!; for (const w of adj.get(v) ?? []) if (!seen.has(w)) { seen.add(w); st.push(w); } }
      return seen.size;
    })();
    const pieces = new Map<number, number[]>(); // v -> sizes of child subtrees separated by removing v
    const stack: { v: number; parent: number; it: Iterator<number> }[] = [];
    disc.set(root, t); low.set(root, t); size.set(root, 1); t++;
    stack.push({ v: root, parent: -1, it: (adj.get(root) ?? new Set<number>()).values() });
    let rootChildren = 0;
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const nx = top.it.next();
      if (!nx.done) {
        const w = nx.value;
        if (w === top.parent) continue;
        if (disc.has(w)) {
          low.set(top.v, Math.min(low.get(top.v)!, disc.get(w)!));
        } else {
          disc.set(w, t); low.set(w, t); size.set(w, 1); t++;
          if (top.v === root) rootChildren++;
          stack.push({ v: w, parent: top.v, it: (adj.get(w) ?? new Set<number>()).values() });
        }
        continue;
      }
      stack.pop();
      const parent = stack[stack.length - 1];
      if (!parent) continue;
      const p = parent.v, c = top.v;
      low.set(p, Math.min(low.get(p)!, low.get(c)!));
      size.set(p, size.get(p)! + size.get(c)!);
      if (low.get(c)! >= disc.get(p)!) {
        const list = pieces.get(p) ?? [];
        list.push(size.get(c)!);
        pieces.set(p, list);
      }
    }
    for (const [v, kids] of pieces) {
      if (v === root && rootChildren < 2) continue; // a root is a cut node only with 2+ DFS children
      const separated = kids.reduce((a, b) => a + b, 0);
      const rest = compSize - 1 - separated;
      const biggest = Math.max(rest, ...kids);
      const stranded = compSize - 1 - biggest;
      if (stranded > 0) out.set(v, stranded);
    }
  }
  return out;
}

/** Brandes betweenness centrality (unweighted), normalized to the share of all shortest paths. */
export function betweenness(adj: Adj): Map<number, number> {
  const nodes = [...adj.keys()];
  const cb = new Map<number, number>(nodes.map((v) => [v, 0]));
  for (const s of nodes) {
    const stack: number[] = [];
    const pred = new Map<number, number[]>();
    const sigma = new Map<number, number>([[s, 1]]);
    const dist = new Map<number, number>([[s, 0]]);
    const queue: number[] = [s];
    let qi = 0;
    while (qi < queue.length) {
      const v = queue[qi++]!;
      stack.push(v);
      const dv = dist.get(v)!;
      for (const w of adj.get(v) ?? []) {
        if (!dist.has(w)) { dist.set(w, dv + 1); queue.push(w); }
        if (dist.get(w) === dv + 1) {
          sigma.set(w, (sigma.get(w) ?? 0) + sigma.get(v)!);
          const pl = pred.get(w);
          if (pl) pl.push(v); else pred.set(w, [v]);
        }
      }
    }
    const delta = new Map<number, number>();
    while (stack.length) {
      const w = stack.pop()!;
      for (const v of pred.get(w) ?? []) {
        delta.set(v, (delta.get(v) ?? 0) + (sigma.get(v)! / sigma.get(w)!) * (1 + (delta.get(w) ?? 0)));
      }
      if (w !== s) cb.set(w, cb.get(w)! + (delta.get(w) ?? 0));
    }
  }
  // Undirected: each pair counted twice. Normalize by the number of pairs not involving v.
  const n = nodes.length;
  const norm = n > 2 ? (n - 1) * (n - 2) : 1;
  for (const [v, x] of cb) cb.set(v, x / norm);
  return cb;
}

/** Deterministic PRNG (mulberry32) so the random-failure curve is stable between runs. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Largest-component size (as a fraction of all nodes) after removing the first k nodes of `order`,
 * for k = 0..order.length. Runs in reverse with union-find: start with the never-removed nodes,
 * then add removed nodes back last-removed-first, so the whole curve costs about one pass.
 */
export function failureCurve(adj: Adj, order: number[]): number[] {
  const n = adj.size;
  if (!n) return [];
  const removed = new Set(order);
  const parent = new Map<number, number>();
  const sz = new Map<number, number>();
  let largest = 0;
  const find = (x: number): number => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (parent.get(c) !== r) { const nx = parent.get(c)!; parent.set(c, r); c = nx; }
    return r;
  };
  const activate = (v: number) => {
    parent.set(v, v); sz.set(v, 1); largest = Math.max(largest, 1);
    for (const w of adj.get(v) ?? []) {
      if (!parent.has(w)) continue;
      let a = find(v), b = find(w);
      if (a === b) continue;
      if (sz.get(a)! < sz.get(b)!) [a, b] = [b, a];
      parent.set(b, a); sz.set(a, sz.get(a)! + sz.get(b)!);
      largest = Math.max(largest, sz.get(a)!);
    }
  };
  for (const v of adj.keys()) if (!removed.has(v)) activate(v);
  const curve: number[] = new Array(order.length + 1);
  curve[order.length] = largest / n;
  for (let k = order.length - 1; k >= 0; k--) {
    activate(order[k]!);
    curve[k] = largest / n;
  }
  return curve;
}

/** Random-failure curve averaged over `runs` seeded shuffles. */
export function randomFailureCurve(adj: Adj, removeCount: number, runs = 10, seed = 42): number[] {
  const nodes = [...adj.keys()];
  const k = Math.min(removeCount, nodes.length);
  const sum = new Array(k + 1).fill(0);
  const rand = rng(seed);
  for (let r = 0; r < runs; r++) {
    const a = [...nodes];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
    const c = failureCurve(adj, a.slice(0, k));
    for (let i = 0; i <= k; i++) sum[i] += c[i] ?? 0;
  }
  return sum.map((x) => x / runs);
}

/**
 * Louvain community detection (modularity optimisation), deterministic: nodes are visited in
 * ascending id order and ties keep the current community, so the same graph always yields the
 * same clusters and the map colors stay stable between snapshots. Returns node -> community
 * (communities renumbered 0..k-1, largest first) and the final modularity.
 */
export function louvain(adj: Adj, maxLevels = 10): { community: Map<number, number>; modularity: number } {
  // Work on an integer-indexed weighted graph so levels can be aggregated.
  const ids = [...adj.keys()].sort((a, b) => a - b);
  const index = new Map(ids.map((v, i) => [v, i]));
  let n = ids.length;
  let nbrs: Map<number, number>[] = ids.map(() => new Map());
  for (const [v, set] of adj) {
    const i = index.get(v)!;
    for (const w of set) nbrs[i]!.set(index.get(w)!, 1);
  }
  const m2 = nbrs.reduce((a, nb) => a + [...nb.values()].reduce((x, y) => x + y, 0), 0); // 2m
  // membership of each ORIGINAL node in the current level's super-node
  let member = ids.map((_, i) => i);
  if (m2 === 0) return { community: new Map(ids.map((v, i) => [v, i])), modularity: 0 };

  for (let level = 0; level < maxLevels; level++) {
    const deg = nbrs.map((nb, i) => [...nb.entries()].reduce((a, [j, w]) => a + (j === i ? 2 * w : w), 0));
    const comm = Array.from({ length: n }, (_, i) => i);
    const tot = [...deg];
    let improved = false;
    let moved = true;
    let passes = 0;
    while (moved && passes++ < 50) {
      moved = false;
      for (let i = 0; i < n; i++) {
        const ci = comm[i]!;
        const ki = deg[i]!;
        // weights from i to each neighbouring community
        const wTo = new Map<number, number>();
        for (const [j, w] of nbrs[i]!) {
          if (j === i) continue;
          wTo.set(comm[j]!, (wTo.get(comm[j]!) ?? 0) + w);
        }
        tot[ci] = tot[ci]! - ki;
        let best = ci;
        let bestGain = (wTo.get(ci) ?? 0) - (tot[ci]! * ki) / m2;
        for (const [c, w] of [...wTo.entries()].sort((a, b) => a[0] - b[0])) {
          const gain = w - (tot[c]! * ki) / m2;
          if (gain > bestGain + 1e-12) { bestGain = gain; best = c; }
        }
        tot[best] = tot[best]! + ki;
        if (best !== ci) { comm[i] = best; moved = true; improved = true; }
      }
    }
    if (!improved) break;
    // Renumber and aggregate.
    const remap = new Map<number, number>();
    for (const c of comm) if (!remap.has(c)) remap.set(c, remap.size);
    member = member.map((s) => remap.get(comm[s]!)!);
    const k = remap.size;
    const agg: Map<number, number>[] = Array.from({ length: k }, () => new Map());
    for (let i = 0; i < n; i++) {
      const a = remap.get(comm[i]!)!;
      for (const [j, w] of nbrs[i]!) {
        const b = remap.get(comm[j]!)!;
        // An edge between two distinct members is seen from both ends; an existing self-loop
        // (a super-node's internal weight from the previous level) is seen once, so count it
        // twice here to put both on the same footing before the halving below.
        agg[a]!.set(b, (agg[a]!.get(b) ?? 0) + (j === i ? 2 * w : w));
      }
    }
    // Every internal weight is now counted from both ends; halve so a self-loop holds the internal
    // edge weight once, matching the j === i convention (self-loop adds 2w to degree) above.
    for (let a = 0; a < k; a++) { const s = agg[a]!.get(a); if (s != null) agg[a]!.set(a, s / 2); }
    nbrs = agg;
    n = k;
    if (k === 1) break;
  }

  // Final communities, renumbered largest first (ties by smallest member id).
  const groups = new Map<number, number[]>();
  ids.forEach((v, i) => { const c = member[i]!; const g = groups.get(c) ?? []; g.push(v); groups.set(c, g); });
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length || a[0]! - b[0]!);
  const community = new Map<number, number>();
  ordered.forEach((g, ci) => { for (const v of g) community.set(v, ci); });
  return { community, modularity: modularity(adj, community) };
}

/** Newman modularity Q of a partition of an unweighted undirected graph. */
export function modularity(adj: Adj, community: Map<number, number>): number {
  const m2 = [...adj.values()].reduce((a, s) => a + s.size, 0);
  if (!m2) return 0;
  const tot = new Map<number, number>();
  let inside = 0;
  for (const [v, set] of adj) {
    const c = community.get(v)!;
    tot.set(c, (tot.get(c) ?? 0) + set.size);
    for (const w of set) if (community.get(w) === c) inside += 1;
  }
  let q = inside / m2;
  for (const t of tot.values()) q -= (t / m2) ** 2;
  return q;
}
