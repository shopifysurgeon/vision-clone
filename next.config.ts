import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Agent SDK spawns its own CLI binary, so it must not be bundled.
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
  experimental: { serverActions: { bodySizeLimit: "25mb" } }, // screenshots for the build chat
};

export default nextConfig;
