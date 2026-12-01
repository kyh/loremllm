import { MARKDOWN_CONTENT_TYPE } from "#/lib/agent/accept.ts";
import { renderLlmsTxt } from "#/lib/agent/llms-txt.ts";
import { source } from "#/lib/source.ts";

export const GET = () =>
  new Response(
    renderLlmsTxt(
      source.getPages().map((page) => ({
        href: `${page.url}.md`,
        label: page.data.title,
        text: page.data.description,
      })),
    ),
    {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
        "Content-Type": MARKDOWN_CONTENT_TYPE,
      },
    },
  );
