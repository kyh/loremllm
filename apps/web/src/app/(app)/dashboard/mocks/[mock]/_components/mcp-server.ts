import { z } from "zod";

import { jsonValue } from "./fields.ts";

const scenario = z.object({ name: z.string().optional() });

const mcpServer = z.object({
  prompts: z.array(z.object({ name: z.string() })).default([]),
  resources: z.array(z.object({ name: z.string() })).default([]),
  tools: z
    .record(
      z.string(),
      z.object({ description: z.string().optional(), scenarios: z.array(scenario) }),
    )
    .default({}),
});

const parse = (json: string) => {
  try {
    return mcpServer.safeParse(jsonValue.parse(JSON.parse(json))).data;
  } catch {
    return null;
  }
};

/** What the `mcp` block being edited offers, or null while it can't be read. */
export const readMcpServer = (json: string) => {
  const server = parse(json);

  return server === null || server === undefined
    ? null
    : {
        prompts: server.prompts.map(({ name }) => name),
        resources: server.resources.map(({ name }) => name),
        tools: Object.entries(server.tools).map(([name, { description, scenarios }]) => ({
          description,
          name,
          scenarios: scenarios.map((item, index) => item.name ?? String(index)),
        })),
      };
};
