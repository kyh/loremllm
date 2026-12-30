import { ORPCError } from "@orpc/server";
import { and, eq } from "@repo/db";
import { apiKey } from "@repo/db/drizzle-schema";

import { can, os, requireProject } from "../orpc.ts";
import { apiKeyFields, createApiKey } from "./api-key-store.ts";

const MAX_KEYS = 50;

const scoped = os.apiKey.use(requireProject);

export const apiKeyRouter = {
  create: scoped.create.use(can("keys:write")).handler(async ({ context, input }) => {
    const held = context.apiKey?.scopes;

    if (held !== undefined && input.scopes.some((scope) => !held.includes(scope))) {
      throw new ORPCError("FORBIDDEN", {
        message: "A key can't create one with scopes it doesn't have itself.",
      });
    }

    const { organizationId } = context;
    const existing = await context.db.$count(apiKey, eq(apiKey.organizationId, organizationId));

    if (existing >= MAX_KEYS) {
      throw new ORPCError("CONFLICT", {
        message: `A project can have ${MAX_KEYS} keys. Revoke one you no longer use.`,
      });
    }

    return await createApiKey(context.db, { ...input, organizationId });
  }),

  list: scoped.list.use(can("keys:write")).handler(async ({ context }) => {
    const keys = await context.db.query.apiKey.findMany({
      orderBy: { createdAt: "desc" },
      where: { organizationId: context.organizationId },
    });

    return keys.map(apiKeyFields);
  }),

  revoke: scoped.revoke.use(can("keys:write")).handler(async ({ context, input }) => {
    const [revoked] = await context.db
      .delete(apiKey)
      .where(and(eq(apiKey.id, input.id), eq(apiKey.organizationId, context.organizationId)))
      .returning({ id: apiKey.id });

    if (revoked === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Key not found" });
    }

    return { success: true } as const;
  }),
};
