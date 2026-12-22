import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // pdfjs + the native canvas binding must stay outside the bundler: they load
  // platform binaries and worker files at runtime (see lib/pdf-render.ts).
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"],
  // pdfjs resolves its worker, standard fonts and wasm decoders by path at
  // runtime, so nothing statically references them and file tracing drops
  // them from the lambda. Ship them explicitly: without the worker,
  // getDocument() dies with "Setting up fake worker failed"; without the
  // fonts, rasterised scans render with the text missing.
  outputFileTracingIncludes: {
    "/api/projects/**": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdfjs-dist/standard_fonts/**",
      "./node_modules/pdfjs-dist/wasm/**",
    ],
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: "/me/:path*", headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" }] },
      // Driver portal: location for the depot check-in, camera for the Alertmeter photo.
      { source: "/checkin/:path*", headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" }] },
    ];
  },
};

export default nextConfig;
