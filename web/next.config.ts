import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Lets the e2e server build into its own folder while `npm run dev` is running.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Do not advertise the framework in an X-Powered-By header.
  poweredByHeader: false,
  // Photo uploads (up to 15 MB) pass through this site to the API; the default buffer is 10 MB.
  experimental: { proxyClientMaxBodySize: "16mb" },
  // Do not write AGENTS.md files during `next dev`.
  agentRules: false,
  // Pages that were retired: send old links somewhere useful.
  async redirects() {
    return [
      { source: "/legal", destination: "/terms", permanent: true },
      { source: "/membership", destination: "/contact", permanent: true },
      { source: "/results", destination: "/vote", permanent: false },
      { source: "/faq", destination: "/about", permanent: true },
      { source: "/governance", destination: "/awards", permanent: true },
    ];
  },
  // The browser calls the API on this site's own origin (/api/v1/...), and Next.js forwards it to the
  // Go backend. Same origin means the session cookies need no cross-site settings and no CORS.
  // API_ORIGIN is read at build time, so a Docker image must be built with it set.
  async rewrites() {
    const origin = (process.env.API_ORIGIN ?? "http://localhost:8080").replace(/\/$/, "");
    return [{ source: "/api/v1/:path*", destination: `${origin}/api/v1/:path*` }];
  },
};

export default nextConfig;
