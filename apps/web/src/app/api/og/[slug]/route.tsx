import { problemResponse } from "#/lib/problem.ts";
import { prosePages } from "#/lib/agent/site-pages.ts";

import { renderProseOgImage } from "./prose-og-image.tsx";

/**
 * `/api/og/<slug>`: each prose page's Open Graph card (`prosePageImage` in
 * `page-metadata.ts` points at it).
 */
export const generateStaticParams = () => prosePages.map((page) => ({ slug: page.path.slice(1) }));

export const GET = async (_request: Request, { params }: RouteContext<"/api/og/[slug]">) => {
  const { slug } = await params;
  const page = prosePages.find((candidate) => candidate.path === `/${slug}`);

  if (!page) {
    return problemResponse(404, `No Open Graph image for /${slug}.`);
  }

  return await renderProseOgImage(page);
};
