import { effectiveConfig } from "../db/appsettings.ts";
import { pickClientIp, type ClientIpHeader } from "../lib/clientip.ts";

/** Client address of a request, read from the header named by server.client_ip_header. */
export async function requestClientIp(req: { headers: { get(name: string): string | null } }): Promise<string> {
  let mode: ClientIpHeader = "x-forwarded-for";
  try { mode = (await effectiveConfig()).server.client_ip_header; } catch { /* DB down: safe default */ }
  return pickClientIp((h) => req.headers.get(h), mode);
}
