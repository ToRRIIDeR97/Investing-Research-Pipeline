import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The XBRL warehouse (services/xbrl) is a separate Python service; keep it out of server file traces.
  outputFileTracingExcludes: { "*": ["services/**"] },
  // No page may be framed, so the approval buttons can't be overlaid by another site. Responses are never
  // content-sniffed (a stored filing or upload can't be read as HTML or script), and pages get no device APIs.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        // No plugins, no <base> rewrite of relative URLs, and forms post only to this app. Script and style
        // sources stay open: Next's inline bootstrap scripts would need per-request nonces.
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
      ],
    }];
  },
};

export default nextConfig;
