import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const rawBackendUrl = process.env.BACKEND_URL || "http://127.0.0.1:8787";
// Remove trailing slash if present to avoid double-slashes in the rewrite destination
const backendUrl = rawBackendUrl.endsWith("/")
  ? rawBackendUrl.slice(0, -1)
  : rawBackendUrl;

// Album covers come from the iTunes catalog (see migration 0004).
const remotePatterns: NonNullable<NextConfig["images"]>["remotePatterns"] = [
  {
    protocol: "https",
    hostname: "*.mzstatic.com",
    pathname: "/image/thumb/**",
  },
];

// Two shapes (see docs/adr/0007-single-worker-static-export.md):
//  - `next dev`: a server, so /api/* is proxied to the local wrangler backend
//    and sw.js is revalidated through headers.
//  - production builds: a static export in out/ that the Worker serves next to
//    the API on the same origin. There is no Next server then, so rewrites and
//    headers do not apply (/api is just another path on the Worker, and
//    public/_headers sets the sw.js caching).
const nextConfig = (phase: string): NextConfig => {
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return {
      images: { remotePatterns },
      async headers() {
        return [
          {
            // The worker script must never be served from the HTTP cache, or a
            // new deploy could take up to 24h to be noticed by browsers.
            source: "/sw.js",
            headers: [
              {
                key: "Cache-Control",
                value: "no-cache, no-store, must-revalidate",
              },
              {
                key: "Content-Type",
                value: "application/javascript; charset=utf-8",
              },
            ],
          },
        ];
      },
      async rewrites() {
        return [
          {
            source: "/api/:path*",
            destination: `${backendUrl}/api/:path*`,
          },
        ];
      },
    };
  }

  return {
    output: "export",
    images: { unoptimized: true, remotePatterns },
  };
};

export default nextConfig;
