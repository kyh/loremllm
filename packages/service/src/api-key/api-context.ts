import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";

import type { ORPCContext } from "../orpc.ts";
import { enforceProjectRateLimit } from "../rate-limit/rate-limit.ts";
import { authenticateApiKey } from "./api-key-store.ts";

/** The context of a REST request, whose project key is its only credential: a session is never read. */
export const createApiContext = async (headers: Headers) => {
  const apiKey = await authenticateApiKey(db, headers);

  if (apiKey === undefined) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "Send a project key as `Authorization: Bearer lm_live_…`.",
    });
  }

  await enforceProjectRateLimit(db, apiKey.organizationId);

  return { apiKey, db, session: null } satisfies ORPCContext;
};
