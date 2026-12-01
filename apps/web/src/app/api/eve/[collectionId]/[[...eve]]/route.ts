import { createStaticEveHandler } from "@loremllm/eve";

import { createEveSessionStore } from "@repo/service/eve/eve-session-store";

const handleEveRequest = async (
  request: Request,
  context: RouteContext<"/api/eve/[collectionId]/[[...eve]]">,
) => {
  const { collectionId } = await context.params;

  const handler = createStaticEveHandler({
    chunkDelayMs: 20,
    async *mockResponse({ messages }) {
      const { caller } = await import("#/orpc/server.tsx");

      const lastUserMessage = messages.findLast((message) => message.role === "user");

      const query =
        lastUserMessage?.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n") ?? "";

      const queryResult = await caller.interaction.query({
        limit: 1,
        publicId: collectionId,
        query,
      });

      const [bestMatch] = queryResult.matches;

      if (!bestMatch) {
        throw new Error("No matching response found");
      }

      yield { text: bestMatch.output, type: "text" };
    },
    sessionStore: createEveSessionStore(collectionId),
  });

  return await handler(request);
};

export const GET = handleEveRequest;
export const POST = handleEveRequest;
export const OPTIONS = handleEveRequest;
