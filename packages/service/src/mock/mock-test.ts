import type { RouterInputs } from "@repo/contract";
import type { RequestLog } from "loremllm";
import { createMockEngine } from "loremllm";
import { z } from "zod";

import { readDefinition } from "./definition.ts";
import { createGuard } from "./guard.ts";
import { embedHosted, HOSTED_SEMANTIC_THRESHOLD } from "./hosted-embed.ts";
import { fitLog } from "./request-log.ts";

const TOOL_CALL_ID = "call_test";

const messagesOf = ({ prompt, system, toolResult }: RouterInputs["mock"]["test"]) => [
  ...(system === undefined || system === "" ? [] : [{ content: system, role: "system" }]),
  { content: prompt, role: "user" },
  ...(toolResult === undefined
    ? []
    : [
        {
          content: null,
          role: "assistant",
          tool_calls: [
            {
              function: { arguments: "{}", name: toolResult.name },
              id: TOOL_CALL_ID,
              type: "function",
            },
          ],
        },
        {
          content:
            z.string().safeParse(toolResult.output).data ?? JSON.stringify(toolResult.output),
          role: "tool",
          tool_call_id: TOOL_CALL_ID,
        },
      ]),
];

/** What a definition answers to one prompt, with every scenario's comparison, and nothing kept. */
export const testDefinition = async (input: RouterInputs["mock"]["test"]) => {
  const { mock } = readDefinition(input.definition);
  let answered: RequestLog | undefined;

  const engine = createMockEngine(mock, {
    embed: embedHosted,
    guard: createGuard(),
    latency: "none",
    maxPlaceholderChars: 1024 * 1024,
    onRequest: (log) => {
      answered = log;
    },
    semanticThreshold: HOSTED_SEMANTIC_THRESHOLD,
  });

  const response = await engine.fetch("http://mock.internal/v1/chat/completions", {
    body: JSON.stringify({
      messages: messagesOf(input),
      model: mock.model ?? "loremllm-1",
      stream: true,
    }),
    headers: { "content-type": "application/json", "loremllm-latency": "none" },
    method: "POST",
    signal: AbortSignal.timeout(1000),
  });

  await response.body?.cancel();

  if (answered === undefined) {
    throw new Error("The mock took no request");
  }

  return fitLog(answered);
};
