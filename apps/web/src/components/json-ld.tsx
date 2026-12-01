import type { Graph } from "schema-dts";

import { serializeJsonLd } from "#/lib/agent/structured-data.ts";

export const JsonLd = ({ graph }: { graph: Graph }) => (
  <script
    type="application/ld+json"
    // oxlint-disable-next-line react/no-danger -- Next's JSON-LD guide renders the script this way; serializeJsonLd escapes "<"
    dangerouslySetInnerHTML={{ __html: serializeJsonLd(graph) }}
  />
);
