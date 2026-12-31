import { randomUUID } from "node:crypto";
import { eq } from "@repo/db";
import { mockCollection } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { can, os, requireActiveOrganization, requireSession } from "../orpc.ts";
import { collectionFields, findOwnedCollection } from "./owned.ts";

const scoped = os.collection.use(requireSession).use(requireActiveOrganization);

export const collectionRouter = {
  byId: scoped.byId.handler(async ({ context, input }) => {
    const collection = await context.db.query.mockCollection.findFirst({
      where: { id: input.collectionId, organizationId: context.organizationId },
      with: {
        interactions: {
          // WARNING: libsql's JSON protocol cannot carry the embedding blob.
          columns: { vector: false },
          orderBy: { updatedAt: "desc" },
        },
      },
    });

    if (!collection) {
      throw new ORPCError("NOT_FOUND", {
        message: "Collection not found",
      });
    }

    return {
      ...collectionFields(collection),
      interactions: collection.interactions.map((interaction) => ({
        createdAt: interaction.createdAt,
        description: interaction.description,
        id: interaction.id,
        input: interaction.input,
        output: interaction.output,
        responseSchema: interaction.responseSchema,
        title: interaction.title,
        updatedAt: interaction.updatedAt,
      })),
    };
  }),

  create: scoped.create.use(can("mocks:write")).handler(async ({ context, input }) => {
    const [collection] = await context.db
      .insert(mockCollection)
      .values({
        description: input.description ?? null,
        isPublic: input.isPublic ?? false,
        metadata: input.metadata ?? {},
        minSimilarity: input.minSimilarity ?? 0,
        name: input.name,
        organizationId: context.organizationId,
        publicId: input.publicId ?? randomUUID(),
      })
      .returning();

    if (!collection) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create collection",
      });
    }

    return { ...collectionFields(collection), interactionCount: 0 };
  }),

  delete: scoped.delete.use(can("mocks:write")).handler(async ({ context, input }) => {
    const collection = await findOwnedCollection(context, input.collectionId);

    await context.db.delete(mockCollection).where(eq(mockCollection.id, collection.id));

    return { success: true } as const;
  }),

  list: scoped.list.handler(async ({ context }) => {
    const collections = await context.db.query.mockCollection.findMany({
      orderBy: { updatedAt: "desc" },
      where: { organizationId: context.organizationId },
      with: {
        interactions: {
          columns: { id: true },
        },
      },
    });

    return collections.map(({ interactions, ...collection }) => ({
      ...collectionFields(collection),
      interactionCount: interactions.length,
    }));
  }),

  update: scoped.update.use(can("mocks:write")).handler(async ({ context, input }) => {
    const collection = await findOwnedCollection(context, input.collectionId);

    // WARNING: write only what was sent (Drizzle skips undefined): the values read above may be stale, and writing isPublic back can undo a "Make private".
    const [updatedCollection] = await context.db
      .update(mockCollection)
      .set({
        description: input.description === undefined ? undefined : input.description.trim() || null,
        isPublic: input.isPublic,
        metadata: input.metadata,
        minSimilarity: input.minSimilarity,
        name: input.name,
        updatedAt: new Date(),
      })
      .where(eq(mockCollection.id, collection.id))
      .returning();

    if (!updatedCollection) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to update collection",
      });
    }

    return collectionFields(updatedCollection);
  }),
};
