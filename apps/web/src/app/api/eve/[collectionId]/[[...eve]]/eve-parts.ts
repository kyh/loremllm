import type { EveMessage } from "@loremllm/eve";
import type { DynamicToolUIPart, TextUIPart } from "ai";

import { parseMarkdownChunks } from "#/lib/markdown-chunks.ts";

const unusedId = (id: string, used: Set<string>) => {
  let candidate = id;

  for (let repeat = 2; used.has(candidate); repeat += 1) {
    candidate = `${id}-${repeat}`;
  }

  return candidate;
};

/**
 * A stored markdown reply as the parts an eve turn streams, each ```tool fence
 * as a tool call. eve's client ignores a call id it has already seen in the
 * session, so an id `history` (or this reply) already used gets a numbered suffix.
 */
export const markdownToEveParts = (markdown: string, history: EveMessage[]) => {
  const usedIds = new Set(
    history.flatMap((message) =>
      message.parts.flatMap((part) => ("toolCallId" in part ? [part.toolCallId] : [])),
    ),
  );

  const parts = parseMarkdownChunks(markdown).flatMap<TextUIPart | DynamicToolUIPart>((chunk) => {
    if (chunk.type === "text") {
      return chunk.text.trim() === "" ? [] : [chunk];
    }

    const toolCallId = unusedId(chunk.toolCallId, usedIds);
    usedIds.add(toolCallId);

    return [{ ...chunk, toolCallId, type: "dynamic-tool" }];
  });

  return parts.length > 0 ? parts : [{ text: markdown, type: "text" } satisfies TextUIPart];
};
