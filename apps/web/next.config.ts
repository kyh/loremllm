import type { NextConfig } from "next";
import { createMDX } from "fumadocs-mdx/next";

type ImageConfig = NonNullable<NextConfig["images"]>;

type RemotePatterns = NonNullable<ImageConfig["remotePatterns"]>;

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const getRemotePatterns = () => {
  const remotePatterns: RemotePatterns = [];

  if (!IS_PRODUCTION) {
    remotePatterns.push(
      {
        hostname: "127.0.0.1",
        protocol: "http",
      },
      {
        hostname: "localhost",
        protocol: "http",
      },
    );
  }

  return remotePatterns;
};

// WARNING: frame-ancestors stays the only CSP directive: a strict script-src needs per-request nonces, which cacheComponents' prerendered shells cannot carry.
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
];

const transpilePackages = [
  "@loremllm/ai-sdk",
  "@loremllm/eve",
  "@repo/contract",
  "@repo/service",
  "@repo/ui",
];

const config: NextConfig = {
  // WARNING: on, next dev rewrites AGENTS.md and CLAUDE.md when it detects an agent.
  agentRules: false,
  cacheComponents: true,
  env: {
    BUILT_AT: new Date().toISOString(),
  },
  headers: () => [{ headers: SECURITY_HEADERS, source: "/:path*" }],
  images: {
    remotePatterns: getRemotePatterns(),
  },
  pageExtensions: ["js", "jsx", "md", "mdx", "ts", "tsx"],
  partialPrefetching: true,
  reactStrictMode: true,
  transpilePackages,
};

const withMDX = createMDX();

export default withMDX(config);
