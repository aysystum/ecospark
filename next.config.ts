import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseWs = supabase.replace(/^https:/, "wss:");

/**
 * Security headers — spec §6.3. The CSP is production-only because the dev
 * server's HMR needs eval. Allowances: blob: workers/images for three.js and
 * texture decoding, Supabase for REST/Realtime/Storage, HIBP is called
 * server-side only so it needs no client allowance.
 */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabase}`.trim(),
  "font-src 'self' data:",
  `connect-src 'self' ${supabase} ${supabaseWs}`.trim(),
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Camera for proof photos and coarse geolocation for geo tasks, own origin only.
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isProd
    ? [
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        { key: "Content-Security-Policy", value: csp },
      ]
    : []),
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  // The desktop preview serves the dev app from 127.0.0.1 while Next's dev
  // client expects `localhost`; without this the HMR handshake is refused and
  // the page never hydrates. Development only — no effect on a build.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  partialPrefetching: true,
  poweredByHeader: false,
  experimental: {
    // Proof photos (§11.3). The client downscales to ≤2048px first, so real
    // uploads are ~1–2 MB; this is the ceiling, with multipart overhead.
    serverActions: { bodySizeLimit: "13mb" },
  },
  images: {
    formats: ["image/avif", "image/webp"],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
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
