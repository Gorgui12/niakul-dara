/** @type {import('next').NextConfig} */
const API_URL = process.env.API_URL ?? "http://localhost:3000";

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@nakul/ui", "@nakul/api-client"],
  // Hôtes d'images autorisés pour next/image (Cloudinary par défaut) : IMAGE_HOSTS=hôte1,hôte2
  images: {
    remotePatterns: [...new Set(["res.cloudinary.com", ...(process.env.IMAGE_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean)])].map((hostname) => ({ protocol: "https", hostname })),
    formats: ["image/avif", "image/webp"],
  },
  webpack(config) {
    // Les paquets du monorepo importent « ./x.js » pour des fichiers .ts/.tsx (convention TypeScript ESM).
    config.resolve.extensionAlias = { ...(config.resolve.extensionAlias ?? {}), ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
  async rewrites() {
    // Le navigateur parle à l'API via le même domaine : le cookie de session reste « first-party ».
    return [
      { source: "/api/v1/:path*", destination: `${API_URL}/api/v1/:path*` },
      { source: "/dev/:path*", destination: `${API_URL}/dev/:path*` },
    ];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
      ],
    }];
  },
};
export default nextConfig;
