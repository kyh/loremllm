import { ORPCError } from "@orpc/server";
import { z } from "zod";

import type { ProblemType } from "./problem.ts";

const collectionMissing = z.object({
  code: z.literal("NOT_FOUND"),
  data: z.object({ missing: z.literal("collection") }),
});

const FAILURE_TYPES = new Map<unknown, ProblemType>([
  ["BAD_REQUEST", "invalid-request"],
  ["FORBIDDEN", "forbidden"],
  ["NOT_FOUND", "no-scenario-matched"],
  ["TOO_MANY_REQUESTS", "loremllm-rate-limit"],
]);

/**
 * The documented error type of a `findBestMatch` failure, or undefined when it
 * isn't one a caller can act on (the embedding provider is down, say).
 */
export const matchFailureType = (error: Error) => {
  const code: unknown = error instanceof ORPCError ? error.code : undefined;

  return collectionMissing.safeParse(error).success ? "mock-not-found" : FAILURE_TYPES.get(code);
};

/**
 * The collection's interaction that best matches `query`, through
 * `interaction.query` (so its access rule, threshold and rate limit apply).
 * Throws the procedure's `ORPCError` (404, 403, 429) when there is none to give.
 */
export const findBestMatch = async (publicId: string, query: string) => {
  const { caller } = await import("#/orpc/server.tsx");

  const {
    matches: [best],
  } = await caller.interaction.query({ limit: 1, publicId, query });

  if (!best) {
    throw new ORPCError("NOT_FOUND", { message: "No matching response found" });
  }

  return best;
};
