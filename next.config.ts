import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "nodemailer"],
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
