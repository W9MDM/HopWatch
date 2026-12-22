import { moduleDenied } from "../../components/ModuleGate.tsx";
import { getMapData, getEstimatedMapNodes, distinctBrokers, getLinkComparison, type MapFilter, type LinkComparison } from "../../db/queries.ts";
import { distinctChannels } from "../../db/settings.ts";
import { effectiveConfig } from "../../db/appsettings.ts";
import { DbError } from "../../components/DbError.tsx";
import { MeshMap, type MeshCoreMapNode } from "../../components/MeshMap.tsx";
import { query } from "../../db/client.ts";
import { cookies } from "next/headers";
import { verifySession, SESSION_COOKIE } from "../../auth/session.ts";
import { pageAccess } from "../../auth/rbac.ts";
import { currentUserPrefs, resolveDefault } from "../../auth/prefs.ts";
import { fuzzPositions, fuzzDecimalsFor, fuzzLatLon } from "../../lib/fuzz.ts";
import { MapIntroBanner } from "../../components/MapIntroBanner.tsx";
import { mapTiles } from "../../lib/maptiles.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata = { title: "Map" };

type SP = Record<string, string | string[] | undefined>;

export default async function MapPage({ searchParams }: { searchParams: Promise<SP> }) {
  const __denied = await moduleDenied("map"); if (__denied) return __denied;
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  // Seed the filter from the user's saved defaults when the URL has no explicit choice; an
  // explicit "all" in the URL overrides the default (see resolveDefault).
  const prefs = await currentUserPrefs();
  const filter: MapFilter = {
    broker: resolveDefault(one("broker"), prefs.default_broker),
    channelId: resolveDefault(one("channel"), prefs.default_channel),
  };

  let real, estimated, brokers: string[], channels: string[], maxAgeMin = 0;
  let center: { lat: number; lon: number; zoom: number } | null = null;
  let guide = { url: "", label: "" };
  try {
    // Position-estimation settings are DB-backed (admin UI) and hot-reload via effectiveConfig().
    const cfg = await effectiveConfig();
    const estimationOn = cfg.position_estimation.enabled;
    maxAgeMin = cfg.server.ui.map_max_age.map;
    guide = cfg.server.ui.hardware_guide;
    const mc = cfg.server.ui.map_center;
    if (mc.lat != null && mc.lon != null) center = { lat: mc.lat, lon: mc.lon, zoom: mc.zoom };
    [real, estimated, brokers, channels] = await Promise.all([
      getMapData(filter),
      estimationOn ? getEstimatedMapNodes(filter) : Promise.resolve([]),
      distinctBrokers(),
      distinctChannels(),
    ]);
  } catch (e) {
    return <DbError error={e} />;
  }

  // Claim controls appear in popups only for signed-in users who can reach owned nodes.
  // Admin status also decides whether positions are fuzzed for this viewer.
  let canClaim = false, isAdmin = false;
  try {
    const jar = await cookies();
    if (verifySession(jar.get(SESSION_COOKIE)?.value)) {
      const access = await pageAccess();
      isAdmin = access.admin;
      canClaim = access.admin || access.modules.has("owned");
    }
  } catch { /* claim button simply hidden if access cannot be resolved */ }

  // Location privacy: round coordinates for non-admins when enabled (opt-in).
  let fuzz: number | null = null;
  try { fuzz = fuzzDecimalsFor(await effectiveConfig(), isAdmin); } catch { /* exact if config unreadable */ }
  const nodes = fuzzPositions([...real.nodes, ...estimated], fuzz);

  // Terrain-vs-measured link overlay: terrain-derived, so it rides the link-budget module (anon never
  // sees it unless the anon role grants that module). The lines are drawn between node ids, so they
  // inherit the fuzzing above rather than carrying their own coordinates.
  let canCompare = false;
  try { const acc = await pageAccess(); canCompare = acc.admin || acc.modules.has("link-budget"); } catch { /* overlay stays hidden */ }
  let comparison: LinkComparison[] = [];
  if (canCompare) { try { comparison = await getLinkComparison(); } catch { /* overlay stays empty */ } }

  // MeshCore overlay (opt-in). Fetched server-side so a Meshtastic-only install (no meshcore
  // config, no mc_node table) takes no round trip and renders exactly as before. The MeshMap
  // only shows the control + hexagons when this array is non-empty.
  let meshcoreNodes: MeshCoreMapNode[] = [];
  try {
    const cfg = await effectiveConfig();
    const mc = (cfg as unknown as { meshcore?: { enabled?: boolean } }).meshcore;
    // The overlay is MeshCore data, so it rides the meshcore module like /api/v1/mc/nodes does,
    // not just the map module, and gets the same fuzz grid as the Meshtastic nodes.
    const acc = await pageAccess();
    if (mc?.enabled && (acc.admin || acc.modules.has("meshcore"))) {
      const rows = await query<{ pubkey: string; name: string | null; role: string | null; lat: number | null; lon: number | null; last_heard: string | null; source_id: string }>(
        `SELECT pubkey, name, role, lat, lon, last_heard, source_id FROM mc_node
          WHERE lat IS NOT NULL AND lon IS NOT NULL
          ORDER BY last_heard DESC LIMIT 2000`,
      );
      meshcoreNodes = fuzzLatLon(rows.map((r) => ({
        pubkey: r.pubkey, name: r.name, role: r.role,
        lat: Number(r.lat), lon: Number(r.lon), last_heard: r.last_heard,
        source_id: r.source_id,
      })), fuzz);
    }
  } catch { /* meshcore layer simply not rendered if the table is absent */ }

  return (
    <div className="space-y-4">
      <MapIntroBanner />
      <div className="flex items-center justify-between">
        <h1 className="eyebrow">
          <span className="eyebrow-bar" />
          Map
        </h1>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-faint">
          <span>{real.nodes.length} positioned</span>
          {estimated.length > 0 && <span>· {estimated.length} estimated</span>}
          {/* Accessible alternative to the canvas map: a fully keyboard/screen-reader
              navigable node roster (a11y audit). */}
          <a href="/nodes" className="rounded-md border border-line px-2 py-0.5 hover:bg-raised hover:text-ink">View as list</a>
          {guide.url && (
            <a href={guide.url} target="_blank" rel="noopener" className="rounded-md border border-accent/50 px-2 py-0.5 text-ink-mute hover:bg-raised hover:text-ink">{guide.label} ↗</a>
          )}
        </div>
      </div>
      {nodes.length === 0 && meshcoreNodes.length === 0 ? (
        <div className="card text-ink-faint">No node positions received yet.</div>
      ) : (
        <MeshMap nodes={nodes} links={real.links} tile={await mapTiles()} brokers={brokers} channels={channels} filter={filter} canClaim={canClaim} defaultMaxAgeMin={maxAgeMin} defaultCenter={center} comparison={comparison} canCompare={canCompare} meshcoreNodes={meshcoreNodes} />
      )}
    </div>
  );
}
