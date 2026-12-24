/** @type {import('next').NextConfig} */
const API_ORIGIN = process.env.API_ORIGIN || "http://127.0.0.1:8000";

const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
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
