import { ORPCError } from "@orpc/server";
import { and, eq } from "@repo/db";
import { apiKey } from "@repo/db/drizzle-schema";

import { can, os, requireActiveOrganization, requireProject, requireSession } from "../orpc.ts";
import { approveLogin, claimLogin } from "./cli-login.ts";
import { apiKeyFields, createApiKey, refuseFullProject } from "./api-key-store.ts";

const scoped = os.apiKey.use(requireProject);

export const apiKeyRouter = {
  approveLogin: os.apiKey
    .use(requireSession)
    .use(requireActiveOrganization)
    .approveLogin.use(can("mocks:read"))
    .handler(async ({ context, input }) => {
      await approveLogin(context.db, {
        ...input,
        organizationId: context.organizationId,
        userId: context.session.user.id,
      });

      return { success: true } as const;
    }),

  claimLogin: os.apiKey.claimLogin.handler(
    async ({ context, input }) => await claimLogin(context.db, input.secret),
  ),

  create: scoped.create.use(can("keys:write")).handler(async ({ context, input }) => {
    const held = context.apiKey?.scopes;

    if (held !== undefined && input.scopes.some((scope) => !held.includes(scope))) {
      throw new ORPCError("FORBIDDEN", {
        message: "A key can't create one with scopes it doesn't have itself.",
      });
    }

    const { organizationId } = context;
    await refuseFullProject(context.db, organizationId);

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
