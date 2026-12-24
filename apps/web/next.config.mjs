/** @type {import('next').NextConfig} */
const API_ORIGIN = process.env.API_ORIGIN || "http://127.0.0.1:8000";

const DEV = process.env.NODE_ENV !== "production";
const WS_URL = process.env.NEXT_PUBLIC_WS_URL; // without it, the app connects to its own address
const WS_ORIGIN = WS_URL ? ` ${new URL(WS_URL).origin}` : "";

// What a page may load. Even if someone smuggled text into the page as code, it could not send data to another
// site, load a script from one, or be shown inside one. Next puts small inline scripts into every page, and the
// pages are built once for everyone, so they cannot carry a nonce: hence 'unsafe-inline' for scripts.
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${DEV ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  `connect-src 'self'${WS_ORIGIN}${DEV ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  images: { unoptimized: true }, // not used: keeps the image converter, a common way in, switched off
  // The browser calls /api/* on this origin; Next proxies to the API service.
  // That keeps the refresh cookie first-party (SameSite=Lax) on Vercel.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
  // Addresses of the first version's screens, still in people's bookmarks and older notifications.
  async redirects() {
    return [["/broker/:path*", "/ap"], ["/app/:path*", "/client"], ["/chat/:path*", "/"], ["/notifications", "/open?page=alerts"], ["/review", "/admin/verification"], ["/admin/signals/:path*", "/admin"], ["/admin/compliance", "/admin/verification"]]
      .map(([source, destination]) => ({ source, destination, permanent: false }));
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "Strict-Transport-Security", value: "max-age=63072000" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
