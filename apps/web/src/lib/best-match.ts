import { ORPCError } from "@orpc/server";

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
