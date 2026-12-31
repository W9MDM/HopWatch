import { notFound } from "next/navigation";
import { moduleDenied } from "../../../components/ModuleGate.tsx";
import { DbError } from "../../../components/DbError.tsx";
import { McDashboard } from "../../../components/McDashboard.tsx";
import { effectiveConfig } from "../../../db/appsettings.ts";
import { getMcDashboard } from "../../../db/mcdashboard.ts";
import { dashRange, dashScope } from "../../../meshcore/dashboard.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "MeshCore dashboard" };

export default async function McDashboardPage({ searchParams }: { searchParams: Promise<{ hours?: string; scope?: string; embed?: string }> }) {
  const denied = await moduleDenied("meshcore"); if (denied) return denied;
  const q = await searchParams;
  let cfg, data;
  try {
    cfg = await effectiveConfig();
    if (cfg.meshcore.enabled) data = await getMcDashboard(cfg, dashRange(q.hours), dashScope(q.scope));
  } catch (e) {
    return <DbError error={e} />;
  }
  if (!data) notFound();
  return <McDashboard initial={data} zone={cfg.server.local_timezone} tempUnit={cfg.server.ui.temperature_unit} embed={q.embed === "1"} />;
}
