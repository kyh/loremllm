import type { Exchange } from "@loremllm/record";
import { z } from "zod";

import { defined, isJsonObject, jsonObject, jsonValue, parseJson } from "../json.ts";
import type {
  McpCallContext,
  McpDefinition,
  McpPrompt,
  McpReplyPart,
  McpResource,
  McpScenario,
  McpTool,
} from "../mcp/types.ts";
import type { JsonObject, JsonValue } from "../types.ts";
import { weighReplies } from "./choices.ts";

const MCP_PATH = "mcp";

const INTERNAL_ERROR = -32_603;

const NOT_RECORDED = "This wasn't recorded.";

const described = {
  description: z.string().optional(),
  name: z.string(),
  title: z.string().optional(),
};

const serverResult = z.object({
  instructions: z.string().optional(),
  serverInfo: z.object({ name: z.string(), version: z.string().optional() }).optional(),
});

const toolsResult = z.object({
  tools: z.array(
    z.object({
      ...described,
      annotations: z
        .object({
          destructiveHint: z.boolean().optional(),
          idempotentHint: z.boolean().optional(),
          openWorldHint: z.boolean().optional(),
          readOnlyHint: z.boolean().optional(),
          title: z.string().optional(),
        })
        .optional(),
      inputSchema: jsonObject.optional(),
      outputSchema: jsonObject.optional(),
    }),
  ),
});

const listedResource = { ...described, mimeType: z.string().optional() };

const resourcesResult = z.object({
  resources: z.array(z.object({ ...listedResource, uri: z.string() })),
});

const templatesResult = z.object({
  resourceTemplates: z.array(z.object({ ...listedResource, uriTemplate: z.string() })),
});

const promptsResult = z.object({
  prompts: z.array(
    z.object({
      ...described,
      arguments: z
        .array(
          z.object({
            description: z.string().optional(),
            name: z.string(),
            required: z.boolean().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

const textBlock = z.object({ text: z.string(), type: z.literal("text") });

const imageBlock = z.object({
  data: z.string(),
  mimeType: z.string(),
  type: z.literal("image"),
});

const linkBlock = z.object({
  ...described,
  mimeType: z.string().optional(),
  type: z.literal("resource_link"),
  uri: z.string(),
});

const toolBlock = z.discriminatedUnion("type", [textBlock, imageBlock, linkBlock]);

const promptBlock = z.discriminatedUnion("type", [textBlock, imageBlock]);

const callResult = z.object({
  content: z.array(jsonValue).default([]),
  isError: z.boolean().default(false),
  structuredContent: jsonValue.optional(),
});

const callError = z.object({ code: z.number(), message: z.string() });

const readResult = z.object({
  contents: z.array(
    z.object({
      blob: z.string().optional(),
      mimeType: z.string().optional(),
      text: z.string().optional(),
      uri: z.string(),
    }),
  ),
});

const promptResult = z.object({
  messages: z.array(z.object({ content: jsonValue, role: z.enum(["assistant", "user"]) })),
});

const callParams = z.object({ arguments: jsonObject.default({}), name: z.string() });

const readParams = z.object({ uri: z.string() });

interface Answer {
  atMs: number;
  error: JsonValue | undefined;
  method: string;
  params: JsonValue;
  result: JsonValue | undefined;
}

const toAnswer = ({ request, response: { atMs, content } }: Exchange) => {
  const answers: Answer[] = [];

  if (content.type === "json" && isJsonObject(content.value)) {
    const { error, result } = content.value;
    answers.push({ atMs, error, method: request.method, params: request.body, result });
  }

  return answers;
};

const resultsOf = <RESULT>(answers: Answer[], method: string, schema: z.ZodType<RESULT>) =>
  answers.flatMap((answer) => {
    const parsed = schema.safeParse(answer.method === method ? answer.result : undefined);

    return parsed.success ? [parsed.data] : [];
  });

const byKey = <ITEM>(items: ITEM[], keyOf: (item: ITEM) => string) => [
  ...new Map(items.map((item) => [keyOf(item), item])).values(),
];

const listedFirst = <ITEM>(listed: ITEM[], used: ITEM[], keyOf: (item: ITEM) => string) => {
  const known = new Set(listed.map(keyOf));

  return byKey([...listed, ...used.filter((item) => !known.has(keyOf(item)))], keyOf);
};

const toParts = (result: z.infer<typeof callResult>) => {
  const { content, isError, structuredContent } = result;
  const structured = JSON.stringify(structuredContent);

  const parts = content.flatMap((written) => {
    const block = toolBlock.safeParse(written);
    const found: McpReplyPart[] = [];

    if (!block.success) {
      return found;
    }

    if (block.data.type === "resource_link") {
      found.push({ ...block.data, type: "resource-link" });
    } else if (block.data.type === "image") {
      found.push(block.data);
    } else if (isError) {
      found.push({ text: block.data.text, type: "tool-error" });
    } else if (
      structured === undefined ||
      JSON.stringify(parseJson(block.data.text)) !== structured
    ) {
      found.push(block.data);
    }

    return found;
  });

  if (isError && !parts.some((part) => part.type === "tool-error")) {
    parts.push({ text: "", type: "tool-error" });
  }

  if (!isError && structuredContent !== undefined) {
    parts.push({ type: "json", value: structuredContent });
  }

  return parts;
};

const readCall = (answer: Answer) => {
  const params = callParams.safeParse(answer.params);
  const result = callResult.safeParse(answer.result);
  const error = callError.safeParse(answer.error);

  if (answer.method !== "tools/call" || !params.success || !(result.success || error.success)) {
    return [];
  }

  const reply: McpReplyPart[] = answer.atMs === 0 ? [] : [{ ms: answer.atMs, type: "delay" }];

  if (result.success) {
    reply.push(...toParts(result.data));
  } else if (error.success) {
    const { code, message } = error.data;
    reply.push({ message, status: code < 0 ? code : INTERNAL_ERROR, type: "error" });
  }

  return [{ input: params.data.arguments, name: params.data.name, reply }];
};

type Call = ReturnType<typeof readCall>[number];

const scenariosOf = (calls: Call[]) =>
  [...Map.groupBy(calls, ({ input }) => JSON.stringify(input)).entries()]
    .toSorted(([left], [right]) => right.length - left.length)
    .flatMap(([written, answers]) => {
      const [first] = answers;

      if (first === undefined) {
        return [];
      }

      const choices = weighReplies<McpReplyPart, McpCallContext>(
        answers.map(({ reply }) => reply),
        (part) => part.type !== "delay",
      );

      const scenario: McpScenario = {
        reply: choices.length === 1 ? first.reply : { choices, type: "one-of" },
      };

      if (written !== "{}") {
        scenario.when = { input: first.input };
      }

      return [scenario];
    });

const toolsOf = (answers: Answer[]) => {
  const calls = Map.groupBy(answers.flatMap(readCall), ({ name }) => name);
  const listed = resultsOf(answers, "tools/list", toolsResult).flatMap(({ tools }) => tools);
  const tools = new Map<string, McpTool>();

  for (const { name, ...tool } of listed) {
    tools.set(name, { ...tool, scenarios: scenariosOf(calls.get(name) ?? []) });
  }

  for (const [name, answered] of calls) {
    if (!tools.has(name)) {
      tools.set(name, { scenarios: scenariosOf(answered) });
    }
  }

  return Object.fromEntries(tools);
};

const readsOf = (answers: Answer[]) =>
  new Map(
    answers.flatMap((answer) => {
      const params = readParams.safeParse(answer.params);
      const [result] = resultsOf([answer], "resources/read", readResult);
      const content = result?.contents[0];

      return params.success && content !== undefined ? [[params.data.uri, content] as const] : [];
    }),
  );

const resourcesOf = (answers: Answer[]) => {
  const reads = readsOf(answers);

  const listed = resultsOf(answers, "resources/list", resourcesResult).flatMap(
    ({ resources }) => resources,
  );

  const templates = resultsOf(answers, "resources/templates/list", templatesResult).flatMap(
    ({ resourceTemplates }) => resourceTemplates,
  );

  const unlisted = [...reads.keys()].map((uri) => ({ name: uri, uri }));

  const resources = listedFirst<z.infer<typeof resourcesResult>["resources"][number]>(
    listed,
    unlisted,
    ({ uri }) => uri,
  ).map((resource) => {
    const { blob, mimeType, text = NOT_RECORDED } = reads.get(resource.uri) ?? {};

    const found: McpResource = {
      ...resource,
      ...(mimeType !== undefined && { mimeType }),
      ...(blob === undefined ? { text } : { blob }),
    };

    return found;
  });

  return [
    ...resources,
    ...byKey(templates, ({ uriTemplate }) => uriTemplate).map((template) => {
      const found: McpResource = { ...template, text: NOT_RECORDED };

      return found;
    }),
  ];
};

const promptsOf = (answers: Answer[]) => {
  const messages = new Map(
    answers.flatMap((answer) => {
      const params = callParams.safeParse(answer.params);
      const [result] = resultsOf([answer], "prompts/get", promptResult);

      return params.success && result !== undefined
        ? [[params.data.name, result.messages] as const]
        : [];
    }),
  );

  const listed = resultsOf(answers, "prompts/list", promptsResult).flatMap(
    ({ prompts }) => prompts,
  );

  const unlisted = [...messages.keys()].map((name) => ({ name }));

  return listedFirst<z.infer<typeof promptsResult>["prompts"][number]>(
    listed,
    unlisted,
    ({ name }) => name,
  ).map((prompt) => {
    const recorded = messages.get(prompt.name);

    const found: McpPrompt = {
      ...prompt,
      messages:
        recorded === undefined
          ? [{ content: { text: NOT_RECORDED, type: "text" }, role: "user" }]
          : recorded.flatMap(({ content, role }) => {
              const block = promptBlock.safeParse(content);

              return block.success ? [{ content: block.data, role }] : [];
            }),
    };

    return found;
  });
};

/** The server a recording is of, or undefined when no tool, resource or prompt was recorded. */
export const mcpFromExchanges = (exchanges: Exchange[]) => {
  const answers = exchanges.filter(({ request }) => request.path === MCP_PATH).flatMap(toAnswer);

  const [server] = ["initialize", "server/discover"].flatMap((method) =>
    resultsOf(answers, method, serverResult),
  );

  const tools = toolsOf(answers);
  const resources = resourcesOf(answers);
  const prompts = promptsOf(answers);

  const about: JsonObject = defined({
    instructions: server?.instructions,
    name: server?.serverInfo?.name,
    version: server?.serverInfo?.version,
  });

  const definition: McpDefinition = {
    ...about,
    ...(Object.keys(tools).length > 0 && { tools }),
    ...(resources.length > 0 && { resources }),
    ...(prompts.length > 0 && { prompts }),
  };

  return Object.keys(tools).length + resources.length + prompts.length > 0 ? definition : undefined;
};
