import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph, edgeCount, components, cutNodes, betweenness, failureCurve, randomFailureCurve, louvain, modularity, rng } from "../src/lib/resilience.ts";

// Two triangles joined by a bridge node 7:  1-2-3 triangle, 3-7, 7-4, 4-5-6 triangle; 8-9 island.
const EDGES: [number, number][] = [[1, 2], [2, 3], [3, 1], [3, 7], [7, 4], [4, 5], [5, 6], [6, 4], [8, 9], [5, 5], [0, 1]];

test("buildGraph drops self-loops and zero ids, edges are undirected", () => {
  const g = buildGraph(EDGES);
  assert.equal(g.size, 9);
  assert.equal(edgeCount(g), 9);
  assert.ok(g.get(7)!.has(3) && g.get(3)!.has(7));
});

test("components are found and sorted largest first", () => {
  const c = components(buildGraph(EDGES));
  assert.deepEqual(c.map((x) => x.length), [7, 2]);
});

test("cutNodes finds the bridge and how many nodes it strands", () => {
  const cut = cutNodes(buildGraph(EDGES));
  // Removing 7 leaves two triangles of 3: one of them (3 nodes) is stranded.
  assert.equal(cut.get(7), 3);
  // Removing 3 strands the 1-2 pair; removing 4 strands 5-6.
  assert.equal(cut.get(3), 2);
  assert.equal(cut.get(4), 2);
  // Triangle members and the island are not cut nodes.
  assert.equal(cut.has(1), false);
  assert.equal(cut.has(8), false);
});

test("cutNodes handles a star (root with many children) and a chain", () => {
  const star = cutNodes(buildGraph([[1, 2], [1, 3], [1, 4]]));
  assert.equal(star.get(1), 2); // remove the hub: three singletons, two stranded
  const chain = cutNodes(buildGraph([[1, 2], [2, 3], [3, 4], [4, 5]]));
  assert.equal(chain.get(3), 2);
  assert.equal(chain.get(2), 1);
  assert.equal(chain.has(1), false);
});

test("betweenness ranks the bridge highest", () => {
  const b = betweenness(buildGraph(EDGES));
  const top = [...b.entries()].sort((x, y) => y[1] - x[1])[0]!;
  assert.equal(top[0], 7);
  assert.equal(b.get(1), 0);
});

test("failureCurve: removing the bridge shrinks the largest component", () => {
  const g = buildGraph(EDGES);
  const c = failureCurve(g, [7]);
  assert.equal(c.length, 2);
  assert.equal(c[0], 7 / 9);
  assert.equal(c[1], 3 / 9);
  const r = randomFailureCurve(g, 3, 5, 1);
  assert.equal(r.length, 4);
  assert.equal(r[0], 7 / 9);
  assert.ok(r[3]! <= r[0]!);
});

test("louvain splits two cliques joined by one edge, deterministically", () => {
  const clique = (ids: number[]) => ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b] as [number, number]));
  const g = buildGraph([...clique([1, 2, 3, 4, 5]), ...clique([10, 11, 12, 13]), [5, 10]]);
  const a = louvain(g);
  const b = louvain(g);
  assert.deepEqual([...a.community], [...b.community]);
  const c1 = a.community.get(1), c2 = a.community.get(10);
  assert.notEqual(c1, c2);
  for (const v of [2, 3, 4, 5]) assert.equal(a.community.get(v), c1);
  for (const v of [11, 12, 13]) assert.equal(a.community.get(v), c2);
  assert.equal(c1, 0); // larger clique first
  assert.ok(a.modularity > 0.3);
  assert.ok(Math.abs(a.modularity - modularity(g, a.community)) < 1e-9);
});

test("louvain handles empty and edgeless input", () => {
  assert.equal(louvain(buildGraph([])).community.size, 0);
  assert.equal(louvain(buildGraph([[1, 2]])).community.get(1), louvain(buildGraph([[1, 2]])).community.get(2));
});

test("louvain never loses modularity across levels (multi-level aggregation regression)", () => {
  // Seeded gateway-and-leaves graph shaped like a real mesh: hubs on a line, each leaf heard by 1-3
  // nearby hubs, some leaf-leaf NeighborInfo links. Before the self-loop fix in the aggregation
  // step this collapsed to one community (Q 0.000) at the final level; it must keep its clusters.
  const r = rng(1);
  const E: [number, number][] = [];
  const H = 12 + Math.floor(r() * 20);
  for (let h = 1; h < H; h++) if (r() < 0.6) E.push([h, h + 1 + Math.floor(r() * 2)]);
  for (let l = 0; l < 250; l++) {
    const leaf = 1000 + l;
    const home = 1 + Math.floor(r() * H);
    const k = 1 + Math.floor(r() * 3);
    for (let i = 0; i < k; i++) E.push([leaf, Math.max(1, Math.min(H, home + Math.floor(r() * 3) - 1))]);
    if (r() < 0.2) E.push([leaf, 1000 + Math.floor(r() * 250)]);
  }
  const graph = buildGraph(E);
  let prev = -1;
  for (const lv of [1, 2, 3, 5, 10]) {
    const q = louvain(graph, lv).modularity;
    assert.ok(q >= prev - 1e-9, `modularity dropped at level ${lv}: ${prev} -> ${q}`);
    prev = q;
  }
  assert.ok(prev > 0.5);
  assert.ok(new Set(louvain(graph).community.values()).size > 3);
});
