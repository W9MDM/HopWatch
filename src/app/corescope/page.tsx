import { moduleDenied } from "../../components/ModuleGate.tsx";
import { effectiveConfig } from "../../db/appsettings.ts";
import { CoreScopeViewer } from "../../components/CoreScopeViewer.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "CoreScope" };

interface CoreScopeSource { id: string; name: string; url: string; enabled: boolean }

// /corescope: embeds one of the configured CoreScope instances inside the HopWatch header/nav.
// Source picker defaults to the first enabled source, matching the admin settings list (and
// skipping any that are localhost-only, since those cannot be reached from the viewer's browser
// when HopWatch is served over the internet).
export default async function CoreScopePage() {
  const denied = await moduleDenied("meshcore");
  if (denied) return denied;

  const cfg = await effectiveConfig();
  const mc = (cfg as unknown as { meshcore?: { enabled?: boolean; corescope?: { enabled?: boolean; url?: string; sources?: CoreScopeSource[] } } }).meshcore;

  const rawSources: CoreScopeSource[] = (mc?.corescope?.sources ?? []).filter((s) => s && s.url && s.enabled !== false);
  // Fall back to the legacy single url as id='local' when no sources list is configured.
  const legacyUrl = mc?.corescope?.url?.trim();
  const sources = rawSources.length > 0
    ? rawSources
    : legacyUrl
      ? [{ id: "local", name: "Local", url: legacyUrl, enabled: true }]
      : [];

  // A loopback URL (localhost / 127.0.0.1) cannot be iframed from the viewer's browser, so flag it
  // so the client-side picker can warn and skip. We keep it in the list rather than drop it: an
  // admin running this page locally may want to reach their local CoreScope.
  const annotated = sources.map((s) => ({
    ...s,
    loopback: /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/i.test(s.url),
  }));

  const subsystemOn = !!(mc?.enabled && mc?.corescope?.enabled);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="eyebrow">
          <span className="eyebrow-bar" />
          CoreScope
        </h1>
        <p className="mt-1 text-[13px] text-ink-faint">
          Live view of a MeshCore CoreScope instance, embedded inside HopWatch. The source picker
          lists every CoreScope you have added under <code>/admin/settings</code> &rarr; MeshCore
          &rarr; CoreScope (node lists). The embedded dashboard runs under its own domain; links and
          state inside it do not update the HopWatch URL bar.
        </p>
      </div>
      <CoreScopeViewer sources={annotated} subsystemOn={subsystemOn} />
    </div>
  );
}
