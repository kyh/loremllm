import type { ResolvedPart } from "./resolve.ts";
import type { MockRequest, Pricing } from "./types.ts";

export interface ReportedUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  /** In dollars, when the mock has `pricing`. */
  cost: number | undefined;
}

const TOKEN = /[\p{L}\p{N}]{1,6}|[^\s\p{L}\p{N}]/gu;

/** About how many tokens a model would count in `text`. An estimate, not a tokenizer. */
export const estimateTokens = (text: string) => text.match(TOKEN)?.length ?? 0;

export const requestTokens = (request: MockRequest) =>
  Math.max(
    1,
    estimateTokens(request.messages.map((message) => JSON.stringify(message.content)).join(" ")),
  );

const partTokens = (part: ResolvedPart) => {
  switch (part.type) {
    case "json":
    case "text": {
      return estimateTokens(part.text);
    }

    case "tool-call": {
      return estimateTokens(`${part.toolName}${JSON.stringify(part.input)}`);
    }

    default: {
      return 0;
    }
  }
};

export const reportUsage = (
  request: MockRequest,
  parts: ResolvedPart[],
  pricing: Pricing | undefined,
) => {
  const stated = parts.findLast((part) => part.type === "usage");
  let reasoning = 0;
  let output = 0;

  for (const part of parts) {
    output += partTokens(part);
    reasoning += part.type === "reasoning" ? estimateTokens(part.text) : 0;
  }

  const inputTokens = stated?.inputTokens ?? requestTokens(request);
  const outputTokens = stated?.outputTokens ?? output + reasoning;

  const usage: ReportedUsage = {
    cachedInputTokens: stated?.cachedInputTokens ?? 0,
    cost:
      pricing === undefined
        ? undefined
        : (inputTokens * pricing.inputPerMillion + outputTokens * pricing.outputPerMillion) /
          1_000_000,
    inputTokens,
    outputTokens,
    reasoningTokens: stated?.reasoningTokens ?? reasoning,
  };

  return usage;
};
