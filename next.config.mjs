// Keep existing local .env files working while migrating to NEXT_PUBLIC_*.
// Only these four browser settings should be included in the client bundle.
const nextConfig = {
  output: "export",
  // Directory indexes let a plain file host serve /raster-preview/ directly.
  trailingSlash: true,
  devIndicators: false,
  env: {
    NEXT_PUBLIC_ARCGIS_API_KEY: process.env.NEXT_PUBLIC_ARCGIS_API_KEY ?? process.env.VITE_ARCGIS_API_KEY ?? "",
    NEXT_PUBLIC_OAUTH_APP_ID: process.env.NEXT_PUBLIC_OAUTH_APP_ID ?? process.env.VITE_OAUTH_APP_ID ?? "",
    NEXT_PUBLIC_PORTAL_URL: process.env.NEXT_PUBLIC_PORTAL_URL ?? process.env.VITE_PORTAL_URL ?? "",
    NEXT_PUBLIC_REQUIRE_LOGIN: process.env.NEXT_PUBLIC_REQUIRE_LOGIN ?? process.env.VITE_REQUIRE_LOGIN ?? "false",
  },
};

export default nextConfig;
