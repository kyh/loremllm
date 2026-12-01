import { absoluteUrl } from "./markdown.ts";
import { prosePages } from "./site-pages.ts";

import type { MetadataRoute } from "next";

export type SitemapEntry = MetadataRoute.Sitemap[number];

/**
 * Every indexable URL. The auth forms and the dashboard are `noindex`, so they are left out. `lastModified` is passed in rather than read from the
 * clock, so the builder stays pure and a deploy stamps one consistent date.
 */
export const buildSitemapEntries = (lastModified: Date) =>
  [
    { changeFrequency: "weekly", lastModified, priority: 1, url: absoluteUrl("/") },
    ...prosePages.map((page) => ({
      changeFrequency: "monthly" as const,
      lastModified,
      priority: page.sitemapPriority ?? 0.5,
      url: absoluteUrl(page.path),
    })),
  ] satisfies SitemapEntry[];
