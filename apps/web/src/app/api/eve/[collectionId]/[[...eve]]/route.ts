import { createStaticEveHandler } from "@loremllm/eve";

import { createEveSessionStore, eveCollectionExists } from "@repo/service/eve/eve-session-store";

import { findBestMatch } from "#/lib/best-match.ts";
import { withPlatformLimitHeaders } from "#/lib/platform-limit.ts";

import { toEveTurnError } from "./eve-error.ts";
import { markdownToEveParts } from "./eve-parts.ts";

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

  let matching: ReturnType<typeof findBestMatch> | undefined;
  let matchFailure: Error | undefined;

  const matchForTurn = async (query: string) => {
    try {
      // WARNING: a turn that lost a race runs this again in the same request: look its answer up once, or it spends the rate limit twice.
      matching ??= findBestMatch(collectionId, query);

      return await matching;
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }

      matchFailure = error;

      throw toEveTurnError(error);
    }
  };

  const handler = createStaticEveHandler({
    chunkDelayMs: 20,
    async *mockResponse({ messages }) {
      const lastUserMessage = messages.findLast((message) => message.role === "user");

      const query =
        lastUserMessage?.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n") ?? "";

      const bestMatch = await matchForTurn(query);

      yield* markdownToEveParts(bestMatch.output, messages);
    },
    sessionStore: createEveSessionStore(collectionId),
  });

  const response = await handler(request);

  return withPlatformLimitHeaders(response, matchFailure);
};

export const GET = handleEveRequest;
export const POST = handleEveRequest;
export const OPTIONS = handleEveRequest;
