import { mapTiles } from "../../lib/maptiles.ts";
import { MeshCoreMaybeMap } from "../../components/MeshCoreMaybeMap.tsx";
import { MESHCORE_SITES } from "../../lib/meshcore-sites.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Hidden/exploratory: not linked in the nav and kept out of search indexes. Reachable only by
// anyone who has the URL. It is a sketch of possible MeshCore tower sites, nothing operational.
export const metadata = { title: "MeshCore (maybe)", robots: { index: false, follow: false } };

export default async function MeshCoreMaybePage() {
  const tile = await mapTiles();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="eyebrow">
          <span className="eyebrow-bar" />
          MeshCore (maybe)
        </h1>
        <p className="mt-1 text-[13px] text-ink-faint">
          Candidate tower sites for a possible MeshCore backbone across the northern third of Indiana.
          Exploratory sketch only: these points are proposed locations, not live nodes, and nothing here
          is wired to ingest. Search the directory or click a marker for coordinates.
        </p>
      </div>
      <MeshCoreMaybeMap sites={MESHCORE_SITES} tile={tile} />
    </div>
  );
}
