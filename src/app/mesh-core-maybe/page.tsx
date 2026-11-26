import { mapTiles } from "../../lib/maptiles.ts";
import { effectiveConfig } from "../../db/appsettings.ts";
import { MeshCoreMaybeMap } from "../../components/MeshCoreMaybeMap.tsx";
import { MESHCORE_SITES } from "../../lib/meshcore-sites.ts";
import type { CoverageParams } from "../../lib/coverage.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Hidden/exploratory: not linked in the nav and kept out of search indexes. Reachable only by
// anyone who has the URL. It is a sketch of possible MeshCore tower sites, nothing operational.
export const metadata = { title: "MeshCore (maybe)", robots: { index: false, follow: false } };

// Used only if the coverage settings cannot be read, so the page still draws a plausible ring.
const FALLBACK_COVERAGE: CoverageParams = {
  defaultEirpDbm: 30, defaultTxPowerDbm: 24, defaultHeightM: 3, rxHeightM: 2,
  rxSensitivityDbm: -128, pathLossExponent: 2.8, referenceLossDb1km: 92, maxRadiusKm: 60,
};

export default async function MeshCoreMaybePage() {
  const tile = await mapTiles();
  let coverageParams = FALLBACK_COVERAGE;
  try {
    const c = (await effectiveConfig()).coverage;
    coverageParams = {
      defaultEirpDbm: c.default_eirp_dbm, defaultTxPowerDbm: c.default_tx_power_dbm, defaultHeightM: c.default_height_m,
      rxHeightM: c.rx_height_m, rxSensitivityDbm: c.rx_sensitivity_dbm, pathLossExponent: c.path_loss_exponent,
      referenceLossDb1km: c.reference_loss_db_1km, maxRadiusKm: c.max_radius_km,
    };
  } catch { /* fall back to a sane default ring */ }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="eyebrow">
          <span className="eyebrow-bar" />
          MeshCore (maybe)
        </h1>
        <p className="mt-1 text-[13px] text-ink-faint">
          Candidate tower sites for a possible MeshCore backbone across the northern third of Indiana.
          Toggle the layers: candidate sites, a predicted ground-coverage ring per site at the chosen
          tower height, and terrain-checked backbone links between nearby towers (green = first Fresnel
          zone clear over real USGS elevation, red = obstructed). Exploratory sketch only: these are
          proposed locations, not live nodes, and nothing here is wired to ingest.
        </p>
      </div>
      <MeshCoreMaybeMap sites={MESHCORE_SITES} tile={tile} coverageParams={coverageParams} />
    </div>
  );
}
