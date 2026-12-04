import { eq } from "@repo/db";
import { mockCollection } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import type { ORPCContext } from "../orpc.ts";

/** A handler's context once `requireActiveOrganization` has run. */
interface TenantContext {
  db: ORPCContext["db"];
  organizationId: string;
}

type Transaction = Parameters<Parameters<ORPCContext["db"]["transaction"]>[0]>[0];

/**
 * The caller's organization's collection, or NOT_FOUND. A collection another
 * organization owns is NOT_FOUND too, so its existence never leaks.
 */
export const findOwnedCollection = async (context: TenantContext, collectionId: string) => {
  const collection = await context.db.query.mockCollection.findFirst({
    where: { id: collectionId, organizationId: context.organizationId },
  });

  if (!collection) {
    throw new ORPCError("NOT_FOUND", { message: "Collection not found" });
  }

  return collection;
};

/** The caller's organization's interaction with its collection, or NOT_FOUND (same rule as collections). */
export const findOwnedInteraction = async (context: TenantContext, interactionId: string) => {
  const interaction = await context.db.query.mockInteraction.findFirst({
    columns: { vector: false },
    where: { id: interactionId },
    with: { collection: true },
  });

  const collection = interaction?.collection;

  if (!interaction || !collection || collection.organizationId !== context.organizationId) {
    throw new ORPCError("NOT_FOUND", { message: "Interaction not found" });
  }

  return { collection, interaction };
};

/** Bumps a collection's `updatedAt`, which orders the dashboard sidebar, after one of its interactions changes. */
export const touchCollection = async (tx: Transaction, collectionId: string, at: Date) => {
  await tx.update(mockCollection).set({ updatedAt: at }).where(eq(mockCollection.id, collectionId));
};

/** The collection fields every collection procedure returns. */
export const collectionFields = (collection: typeof mockCollection.$inferSelect) => ({
  createdAt: collection.createdAt,
  description: collection.description,
  id: collection.id,
  isPublic: collection.isPublic,
  metadata: collection.metadata,
  minSimilarity: collection.minSimilarity,
  name: collection.name,
  publicId: collection.publicId,
  updatedAt: collection.updatedAt,
});
