import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { session as sessionSchema } from "@repo/db/drizzle-schema-auth";
import { contract } from "@repo/contract";
import type { Permission } from "@repo/contract/organization/organization-schema";
import { implement, ORPCError, os as builder } from "@orpc/server";

import { permissionsOfRole, permissionsOfScopes } from "./access/permissions.ts";
import type { ApiKeyPrincipal } from "./api-key/api-key-store.ts";
import type { Session } from "./auth/auth.ts";
import { auth } from "./auth/auth.ts";

/**
 * Builds the per-request context. Callers supply headers rather than reading
 * them here, so the same code serves the fetch handler and the in-process RSC
 * router client, which have no shared request object.
 *
 * @see https://orpc.dev/docs/context
 */
export const createORPCContext = async (opts: {
  headers: Headers;
  /**
   * Pass an already-resolved session to reuse it. RSC callers have usually
   * resolved one via the cached `getSession()` before prefetching; without
   * this they'd pay a second session lookup, because React's cache keys on the
   * function, so a separate `auth.api.getSession` call never dedupes with it.
   * `null` means "resolved, and nobody is logged in" — only `undefined` triggers
   * a lookup here.
   */
  session?: Session | null;
}) => {
  const session =
    opts.session === undefined
      ? await auth.api.getSession({ headers: opts.headers })
      : opts.session;

  return { db, session };
};

export type ORPCContext = Awaited<ReturnType<typeof createORPCContext>> & {
  /** The project key a REST request carries. The dashboard's API takes a session alone. */
  apiKey?: ApiKeyPrincipal;
};

/**
 * Implements @repo/contract. Public procedures implement `os.<feature>.<proc>`
 * directly; `context.session` is still populated when the caller happens to be
 * logged in. Request forgery on /api/orpc is stopped above every procedure
 * here, in two halves: the session cookie's SameSite=Lax denies a cross-*site*
 * POST the session, and the route's Origin check denies the same-site
 * cross-origin POST that SameSite does attach the cookie to.
 *
 * `.use` on the implementer (`os.<feature>.use`) runs before input validation;
 * `.use` on a procedure runs after it. Feature routers are plain objects:
 * `.router()` would re-apply implementer middleware.
 *
 * @see https://orpc.dev/docs/contract/implementation#implementer
 */
export const os = implement(contract).$context<ORPCContext>();

const base = builder.$context<ORPCContext>();

/**
 * Requires a valid session and narrows `context.session.user` to non-nullable
 * for the handler. Pairs with `protectedBase` and `organizationBase`; apply it
 * as `os.<feature>.use(requireSession)`, so it runs before input validation.
 */
export const requireSession = base.middleware(async ({ context, next }) => {
  const { session } = context;

  if (!session?.user) {
    throw new ORPCError("UNAUTHORIZED");
  }

  return await next({
    context: {
      session: { ...session, user: session.user },
    },
  });
});

type SessionContext = ORPCContext & { session: NonNullable<ORPCContext["session"]> };

const resolveMembership = async ({ db: database, session }: SessionContext) => {
  const { activeOrganizationId } = session.session;

  const membership = await database.query.member.findFirst({
    where:
      activeOrganizationId !== undefined &&
      activeOrganizationId !== null &&
      activeOrganizationId !== ""
        ? { organizationId: activeOrganizationId, userId: session.user.id }
        : { userId: session.user.id },
  });

  if (!membership) {
    throw new ORPCError("FORBIDDEN", {
      message: "No active organization found for session",
    });
  }

  if (membership.organizationId !== activeOrganizationId) {
    await database
      .update(sessionSchema)
      .set({ activeOrganizationId: membership.organizationId })
      .where(eq(sessionSchema.id, session.session.id));
  }

  return membership;
};

/**
 * Proves the caller is a member of the session's active organization and
 * exposes it as `context.organizationId`, with what their role allows. Pairs with `organizationBase`; apply
 * it at the implementer after `requireSession`, so it too runs before input
 * validation.
 *
 * The membership row is the authority, not the session: a revoked or stale
 * `activeOrganizationId` would otherwise keep granting every handler that scopes
 * by it access to that tenant's rows. Sessions created during sign-up can miss
 * the active organization (the organization is created in a parallel hook), so
 * an absent one falls back to the user's first membership and persists it.
 */
export const requireActiveOrganization = builder
  .$context<SessionContext>()
  .middleware(async ({ context, next }) => {
    const membership = await resolveMembership(context);

    return await next({
      context: {
        membership,
        organizationId: membership.organizationId,
        permissions: permissionsOfRole(membership.role),
      },
    });
  });

/**
 * Like `requireActiveOrganization`, for what a project key can do too: the project is the key's
 * when the request carries one, else the session's. `can` then checks `context.permissions`.
 */
export const requireProject = base.middleware(async ({ context, next }) => {
  const { apiKey, session } = context;

  if (apiKey !== undefined) {
    return await next({
      context: {
        organizationId: apiKey.organizationId,
        permissions: permissionsOfScopes(apiKey.scopes),
      },
    });
  }

  if (!session?.user) {
    throw new ORPCError("UNAUTHORIZED");
  }

  const { organizationId, role } = await resolveMembership({ ...context, session });

  return await next({ context: { organizationId, permissions: permissionsOfRole(role) } });
});

/**
 * Refuses a caller whose role or key doesn't grant `permission`. Runs after `requireProject` or
 * `requireActiveOrganization`.
 */
export const can = (permission: Permission) =>
  builder
    .$context<ORPCContext & { permissions: ReadonlySet<Permission> }>()
    .middleware(async ({ context, next }) => {
      if (!context.permissions.has(permission)) {
        throw new ORPCError("FORBIDDEN", {
          message:
            context.apiKey === undefined
              ? "Your role in this project doesn't allow this."
              : `This key needs the ${permission} scope.`,
        });
      }

      return await next();
    });
