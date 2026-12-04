import { createStaticEveHandler } from "@loremllm/eve";

import { createEveSessionStore } from "@repo/service/eve/eve-session-store";

import { findBestMatch } from "#/lib/best-match.ts";

const handleEveRequest = async (
  request: Request,
  context: RouteContext<"/api/eve/[collectionId]/[[...eve]]">,
) => {
  const { collectionId } = await context.params;

  const handler = createStaticEveHandler({
    chunkDelayMs: 20,
    async *mockResponse({ messages }) {
      const lastUserMessage = messages.findLast((message) => message.role === "user");

      const query =
        lastUserMessage?.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n") ?? "";

      const bestMatch = await findBestMatch(collectionId, query);

      yield { text: bestMatch.output, type: "text" };
    },
    sessionStore: createEveSessionStore(collectionId),
  });

  return await handler(request);
};

export const GET = handleEveRequest;
export const POST = handleEveRequest;
export const OPTIONS = handleEveRequest;
