import { API_KEY_SCOPES } from "@repo/contract/api-key/api-key-schema";
import { ORPCError } from "@orpc/server";
import { and, eq, gt } from "@repo/db";
import type { Db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { verification } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { permissionsOfRole } from "../access/permissions.ts";
import { createApiKey, refuseFullProject, sha256 } from "./api-key-store.ts";

const APPROVAL_MS = 5 * 60_000;

const approvalSchema = z.object({
  name: z.string(),
  organizationId: z.string(),
  userId: z.string(),
});

type Approval = z.infer<typeof approvalSchema>;

const identifierOf = (request: string) => `cli-login:${request}`;

/**
 * Lets the command line that holds the secret behind `request` take one key, for the next five
 * minutes. No key exists until it does.
 */
export const approveLogin = async (
  db: Db,
  { request, ...approval }: Approval & { request: string },
) => {
  const identifier = identifierOf(request);

  await refuseFullProject(db, approval.organizationId);
  await db.transaction(async (tx) => {
    await tx.delete(verification).where(eq(verification.identifier, identifier));
    await tx.insert(verification).values({
      expiresAt: new Date(Date.now() + APPROVAL_MS),
      id: crypto.randomUUID(),
      identifier,
      value: JSON.stringify(approval),
    });
  });
};

/**
 * Trades an approved login for its key, which can do what the member's role allows at this moment.
 * It replaces the key of an earlier login from the same machine.
 */
export const claimLogin = async (db: Db, secret: string) => {
  const [approved] = await db
    .delete(verification)
    .where(
      and(
        eq(verification.identifier, identifierOf(sha256(secret))),
        gt(verification.expiresAt, new Date()),
      ),
    )
    .returning({ value: verification.value });

  if (approved === undefined) {
    return { status: "pending" } as const;
  }

  const { name, organizationId, userId } = approvalSchema.parse(JSON.parse(approved.value));

  const seat = await db.query.member.findFirst({
    where: { organizationId, userId },
    with: { organization: { columns: { slug: true } } },
  });

  if (!seat?.organization) {
    throw new ORPCError("FORBIDDEN", { message: "You are no longer in this project." });
  }

  const granted = permissionsOfRole(seat.role);
  const scopes = API_KEY_SCOPES.filter((scope) => granted.has(scope));

  const { key } = await db.transaction(async (tx) => {
    await tx
      .delete(apiKey)
      .where(
        and(
          eq(apiKey.organizationId, organizationId),
          eq(apiKey.userId, userId),
          eq(apiKey.name, name),
        ),
      );

    return await createApiKey(tx, { name, organizationId, scopes, userId });
  });

  return { key, project: seat.organization.slug, scopes, status: "approved" } as const;
};
