import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "nodemailer", "playwright"],
  eslint: { ignoreDuringBuilds: true },
  outputFileTracingIncludes: {
    "/api/extension/download": ["./extensions/hauldesk-chrome-extension/**/*"],
  },
};

export default nextConfig;
