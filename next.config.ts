import type { NextConfig } from "next";

/**
 * One id per build, baked into the server and the browser code alike, so an open tab can tell when a newer
 * deployment is live (see components/shell/version-watch).
 */
// Off where neither is set (local builds, the Docker image): the config may load in several build workers,
// so a time-based id could differ between the server and browser bundles.
const BUILD_ID = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || "";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  // Self-contained server bundle for the Docker image. The app needs a long-running Node
  // process (it holds the shared upstream connections), not serverless functions.
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
