import type { EveMessage, EveSessionStore } from "@loremllm/eve";
import { createStaticEveHandler, EveTurnError } from "@loremllm/eve";

import { isDelayFunction } from "../frames.ts";
import { jsonObject } from "../json.ts";
import type { MockProblemError } from "../problem.ts";
import { asError, toProblem } from "../problem.ts";
import type { ParsedRequest } from "../request.ts";
import type { ResolvedPart } from "../resolve.ts";
import type { ChunkDelay } from "../types.ts";
import { readUiMessages, uiMessages } from "./ai-sdk-ui.ts";

const PROBLEM_CODES = {
  internal: "MOCK_RESPONSE_FAILED",
  "invalid-request": "INVALID_REQUEST",
  "mock-not-found": "MOCK_NOT_FOUND",
  "no-scenario-matched": "NO_SCENARIO_MATCHED",
  "reply-schema-mismatch": "REPLY_SCHEMA_MISMATCH",
} satisfies Record<MockProblemError["type"], string>;

type EvePart = EveMessage["parts"][number];

const toEveParts = (parts: ResolvedPart[]) =>
  parts.flatMap<EvePart>((part) => {
    switch (part.type) {
      case "error": {
        throw new EveTurnError(
          `HTTP_${part.status}`,
          part.message ?? `The mock answered with status ${part.status}.`,
        );
      }

      case "fault": {
        throw new EveTurnError(
          `MOCK_FAULT_${part.fault.toUpperCase()}`,
          `The mock broke the turn with a ${part.fault} fault.`,
        );
      }

      case "json":
      case "text": {
        return [{ text: part.text, type: "text" }];
      }

      case "reasoning": {
        return [{ text: part.text, type: "reasoning" }];
      }

      case "tool-call": {
        const call = {
          input: part.input,
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          type: "dynamic-tool",
        } as const;

        if (part.error !== undefined) {
          return [{ ...call, errorText: part.error, state: "output-error" }];
        }

        return part.output === undefined
          ? [{ ...call, state: "input-available" }]
          : [{ ...call, output: part.output, state: "output-available" }];
      }

      default: {
        return [];
      }
    }
  });

interface EveAnswer {
  parts: ResolvedPart[];
}

export interface EveInput {
  sessionStore: EveSessionStore;
  chunkDelayMs: ChunkDelay | undefined;
  answer: (parsed: ParsedRequest) => Promise<EveAnswer>;
}

/** Answers one request of eve's protocol, a turn through `answer`. */
export const handleEve = async (request: Request, input: EveInput) => {
  const handler = createStaticEveHandler({
    chunkDelayMs: (event) => {
      if (input.chunkDelayMs === undefined || !isDelayFunction(input.chunkDelayMs)) {
        return input.chunkDelayMs;
      }

      return input.chunkDelayMs({
        text: event.type === "message.appended" ? event.data.messageDelta : "",
        type: event.type === "actions.requested" ? "tool-call" : "text",
      });
    },
    cors: false,
    async *mockResponse({ id, messages, requestMetadata }) {
      const metadata = jsonObject.safeParse(requestMetadata);

      try {
        const { parts } = await input.answer({
          conversationId: id,
          endpoint: "eve",
          messages: readUiMessages(uiMessages.parse(messages)),
          metadata: metadata.success ? metadata.data : {},
          model: "loremllm-1",
          schema: undefined,
          stream: true,
          tools: [],
        });

        yield* toEveParts(parts);
      } catch (error) {
        if (error instanceof EveTurnError) {
          throw error;
        }

        const problem = toProblem(asError(error) ? error : new Error("The mock failed."));

        throw new EveTurnError(PROBLEM_CODES[problem.type], problem.message);
      }
    },
    sessionStore: input.sessionStore,
  });

  return await handler(request);
};
