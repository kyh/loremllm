import { createStaticEveHandler } from "@loremllm/eve";

import { createEveSessionStore, eveCollectionExists } from "@repo/service/eve/eve-session-store";

import { findBestMatch } from "#/lib/best-match.ts";

import { toEveTurnError } from "./eve-error.ts";
import { markdownToEveParts } from "./eve-parts.ts";

const matchForTurn = async (collectionId: string, query: string) => {
  try {
    return await findBestMatch(collectionId, query);
  } catch (error) {
    throw error instanceof Error ? toEveTurnError(error) : error;
  }
};

const handleEveRequest = async (
  request: Request,
  context: RouteContext<"/api/eve/[collectionId]/[[...eve]]">,
) => {
  const { collectionId } = await context.params;

  if (request.method !== "OPTIONS" && !(await eveCollectionExists(collectionId))) {
    return Response.json(
      { error: "Collection not found.", ok: false },
      { headers: { "access-control-allow-origin": "*", "cache-control": "no-store" }, status: 404 },
    );
  }

  let matching: ReturnType<typeof matchForTurn> | undefined;

  const handler = createStaticEveHandler({
    chunkDelayMs: 20,
    async *mockResponse({ messages }) {
      const lastUserMessage = messages.findLast((message) => message.role === "user");

      const query =
        lastUserMessage?.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n") ?? "";

      // WARNING: a turn that lost a race runs this again in the same request: look its answer up once, or it spends the rate limit twice.
      matching ??= matchForTurn(collectionId, query);
      const bestMatch = await matching;

      yield* markdownToEveParts(bestMatch.output, messages);
    },
    sessionStore: createEveSessionStore(collectionId),
  });

  return await handler(request);
};

export const GET = handleEveRequest;
export const POST = handleEveRequest;
export const OPTIONS = handleEveRequest;
