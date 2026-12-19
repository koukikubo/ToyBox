import type { NextConfig } from "next";

// 静的出力（ADR-01）。サーバー機能は使わない。
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  transpilePackages: ["@toy/shared"],
};

export default nextConfig;
