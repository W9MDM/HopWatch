// Which address a request came from, for rate limits and logging. Pure; no I/O.
//
// HopWatch runs behind a reverse proxy (Cloudflare tunnel, nginx), so the TCP peer is always the
// proxy and the client address arrives in a header. Headers a client sends are passed through, so
// only the value the nearest proxy wrote can be trusted:
//   - x-forwarded-for: proxies APPEND the address they saw, so the RIGHTMOST entry is the one the
//     nearest proxy added. Everything to its left is whatever the client chose to send (taking the
//     leftmost entry let a client dodge the login throttle with a forged header).
//   - cf-connecting-ip: set (and overwritten) by Cloudflare's edge. Right when Cloudflare proxies in
//     front of another proxy, where the rightmost x-forwarded-for entry is a Cloudflare edge IP.
//   - x-real-ip: set by an nginx `proxy_set_header X-Real-IP $remote_addr`.
// The operator picks the one their deployment writes: server.client_ip_header.

export const CLIENT_IP_HEADERS = ["x-forwarded-for", "cf-connecting-ip", "x-real-ip"] as const;
export type ClientIpHeader = (typeof CLIENT_IP_HEADERS)[number];

const clean = (v: string | null | undefined): string => (v ?? "").trim().slice(0, 64);

/** Rightmost non-empty entry of an X-Forwarded-For list. */
export function rightmostForwarded(xff: string | null | undefined): string {
  const parts = (xff ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return clean(parts[parts.length - 1]);
}

/**
 * The client address under the configured header. When that header is absent (a request that
 * did not pass through the expected proxy, e.g. from the LAN), falls back to the rightmost
 * x-forwarded-for entry, then x-real-ip, then "local".
 */
export function pickClientIp(get: (name: string) => string | null, mode: ClientIpHeader): string {
  const chosen = mode === "x-forwarded-for" ? rightmostForwarded(get("x-forwarded-for")) : clean(get(mode));
  return chosen || rightmostForwarded(get("x-forwarded-for")) || clean(get("x-real-ip")) || "local";
}

export function isClientIpHeader(v: unknown): v is ClientIpHeader {
  return typeof v === "string" && (CLIENT_IP_HEADERS as readonly string[]).includes(v);
}
