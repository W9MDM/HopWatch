/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Ingest/worker are separate processes; the Next app is read-mostly.
  // Expose build metadata to the footer and /api/version.
  env: {
    HOPWATCH_GIT_COMMIT: process.env.HOPWATCH_GIT_COMMIT ?? "dev",
  },
  serverExternalPackages: ["mysql2", "kysely"],
  // Security response headers (defense in depth). The CSP is deliberately shaped for this
  // app: MapLibre GL creates web workers from blob: URLs, loads raster tiles as images from
  // configurable https hosts, and Next injects inline bootstrap scripts (hence
  // 'unsafe-inline' for script/style until a nonce pipeline is added). Everything else is
  // locked to same-origin.
  async headers() {
    // Only this site may frame its own pages. To embed the map in another site of yours, add that
    // origin here and drop X-Frame-Options below, which cannot express a second origin.
    const frameAncestors = "frame-ancestors 'self'";
    const csp = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      frameAncestors,
      "form-action 'self'",
      "img-src 'self' data: blob: https:",
      "style-src 'self' 'unsafe-inline'",
      // googletagmanager is allowed so optional Google Analytics (gtag.js) can load when an
      // admin enables it; cloudflareinsights is Cloudflare Web Analytics' beacon (injected by
      // the CF zone). Its telemetry POSTs are covered by the https: connect rule; Zaraz runs
      // from the same-origin /cdn-cgi/ path and needs no extra allowance.
      "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://static.cloudflareinsights.com",
      "worker-src 'self' blob:",
      "connect-src 'self' https:",
      "font-src 'self' data:",
      // /corescope embeds a configured MeshCore CoreScope instance in an iframe (currently
      // ChiMesh and OKIMesh). Without an explicit frame-src, default-src 'self' blocks any
      // cross-origin frame. https: lets an admin add a new CoreScope under /admin/settings
      // without a CSP edit; the embedded page's own scripts stay sandboxed to its origin.
      "frame-src 'self' https:",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
        ],
      },
      // Keep search engines from indexing individual nodes, individual packets and message text.
      // There is one near-identical page per node heard (thousands) and per packet (millions), and
      // messages are other people's chat. A header rather than a robots <meta>: metadata is
      // streamed here, so a tag can arrive too late in the page to count. Do not also Disallow these
      // in robots.txt: a crawler that may not fetch a page never sees its noindex. The /nodes and
      // /packets lists and the maps stay indexable.
      ...[
        "/nodes/:path+",
        "/packets/:path+",
        "/messages/:path*",
        "/api/v1/nodes/:path*",
        "/api/v1/packets/:path*",
        "/api/v1/messages/:path*",
      ].map((source) => ({
        source,
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      })),
    ];
  },
};

export default nextConfig;
