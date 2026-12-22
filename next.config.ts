import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// Phones keep one language's texts; a new version tells them to fetch the updated ones.
const i18nVersion = createHash("sha256").update(readFileSync("src/lib/i18n-messages.ts")).digest("hex").slice(0, 12);
// Kept in the environment because the config is loaded by several build processes, which must agree.
process.env.WT_BUILD_ID ??= Date.now().toString(36);

const nextConfig: NextConfig = {
  env: { I18N_VERSION: i18nVersion, BUILD_ID: process.env.WT_BUILD_ID },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
