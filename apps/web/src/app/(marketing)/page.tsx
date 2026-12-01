import { JsonLd } from "#/components/json-ld.tsx";
import { HomeOutline } from "#/components/marketing/home-outline.tsx";
import {
  AgentTests,
  Capabilities,
  Faq,
  Features,
  Hero,
  Packages,
  Scenarios,
  Steps,
} from "#/components/marketing/landing-sections.tsx";
import { MarketingShell } from "#/components/marketing/marketing-shell.tsx";
import {
  canonicalAlternates,
  homeOpenGraphVideos,
  pageOpenGraph,
  pageTwitter,
} from "#/lib/agent/page-metadata.ts";
import { buildHomeGraph } from "#/lib/agent/structured-data.ts";
import { siteConfig } from "#/lib/site-config.ts";

import type { Metadata } from "next";

export const metadata: Metadata = {
  alternates: canonicalAlternates("/"),
  openGraph: { ...pageOpenGraph("/"), videos: homeOpenGraphVideos },
  title: { absolute: `${siteConfig.name} — ${siteConfig.description}` },
  twitter: pageTwitter(),
};

const Page = () => (
  <MarketingShell>
    <JsonLd graph={buildHomeGraph()} />
    <HomeOutline />
    <Hero />
    <Scenarios />
    <Steps />
    <Features />
    <AgentTests />
    <Capabilities />
    <Packages />
    <Faq />
  </MarketingShell>
);

export default Page;
