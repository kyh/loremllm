import { eq, sql } from "@repo/db";
import { mockInteraction } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { findOwnedCollection, findOwnedInteraction, touchCollection } from "../collection/owned.ts";
import { os, requireActiveOrganization, requireSession } from "../orpc.ts";
import { enforceRateLimit } from "../rate-limit/rate-limit.ts";
import { generateEmbedding } from "./embedding-service.ts";
import {
  buildEmbeddingText,
  interactionReturning,
  planEdit,
  saveEdit,
} from "./interaction-edit.ts";
import { findSimilarInteractions } from "./interaction-search.ts";

const embedOrThrow = async (text: string, subject: string) => {
  try {
    return await generateEmbedding(text);
  } catch (error) {
    console.error(`Failed to generate ${subject} embedding:`, error);
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: `Failed to generate embedding for ${subject}`,
    });
  }
};

const asPercent = (value: number) => `${(value * 100).toFixed(1)}%`;

const scoped = os.interaction.use(requireSession).use(requireActiveOrganization);

// WARNING: keep the window at or under better-auth's longest (60s): its pruning deletes `rate_limit` rows older than that.
const QUERY_RATE_LIMIT = { max: 600, windowSeconds: 60 };

export const interactionRouter = {
  create: scoped.create.handler(async ({ context, input }) => {
    const collection = await findOwnedCollection(context, input.collectionId);

    const embedding = await embedOrThrow(
      buildEmbeddingText({
        description: input.description,
        input: input.input,
        title: input.title,
      }),
      "interaction input",
    );

    const now = new Date();

    return await context.db.transaction(async (tx) => {
      const [interaction] = await tx
        .insert(mockInteraction)
        .values({
          collectionId: collection.id,
          description: input.description ?? null,
          input: input.input,
          output: input.output,
          responseSchema: "LanguageModelV2StreamPart",
          title: input.title ?? "Untitled Interaction",
          vector: sql`vector32(${JSON.stringify(embedding)})`,
        })
        .returning(interactionReturning);

      if (!interaction) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "Failed to create interaction",
        });
      }

      await touchCollection(tx, collection.id, now);

      return interaction;
    });
  }),

  delete: scoped.delete.handler(async ({ context, input }) => {
    const { collection, interaction } = await findOwnedInteraction(context, input.interactionId);

    await context.db.transaction(async (tx) => {
      await tx.delete(mockInteraction).where(eq(mockInteraction.id, interaction.id));
      await touchCollection(tx, collection.id, new Date());
    });

    return { success: true } as const;
  }),

  /**
   * Query endpoint for searching interactions in a collection.
   * Uses vector similarity search to find the best matching interaction.
   *
   * Public collections are queryable by anyone. Private collections are only
   * queryable by members of the owning organization (for dashboard previews).
   * Every query embeds its text through the AI Gateway, so each organization's
   * collections share a rate limit. A refused caller never counts against it.
   */
  query: os.interaction.query.handler(async ({ context, input }) => {
    const collection = await context.db.query.mockCollection.findFirst({
      where: { publicId: input.publicId },
    });

    if (!collection) {
      throw new ORPCError("NOT_FOUND", {
        data: { missing: "collection" },
        message: "Collection not found",
      });
    }

    if (!collection.isPublic) {
      const { session } = context;

      const membership =
        session?.session.activeOrganizationId === collection.organizationId
          ? await context.db.query.member.findFirst({
              where: { organizationId: collection.organizationId, userId: session.user.id },
            })
          : undefined;

      if (!membership) {
        throw new ORPCError("FORBIDDEN", {
          message: "This collection is not public",
        });
      }
    }

    await enforceRateLimit(
      context.db,
      `interaction.query:${collection.organizationId}`,
      QUERY_RATE_LIMIT,
    );

    const queryEmbedding = await embedOrThrow(input.query, "query");

    const rows = await findSimilarInteractions(context.db, {
      collectionId: collection.id,
      embedding: queryEmbedding,
      limit: input.limit ?? 1,
    });

    if (rows.length === 0) {
      throw new ORPCError("NOT_FOUND", {
        message: "No interactions found in this collection",
      });
    }

    const results = rows.filter((row) => row.similarity >= collection.minSimilarity);

    if (results.length === 0) {
      const [best] = rows;

      throw new ORPCError("NOT_FOUND", {
        message: best
          ? `No interaction matched above the similarity threshold (${asPercent(collection.minSimilarity)}). Best match: "${best.title ?? "Untitled"}" at ${asPercent(best.similarity)}.`
          : `No interaction matched above the similarity threshold (${asPercent(collection.minSimilarity)}).`,
      });
    }

    return {
      collectionId: collection.id,
      collectionName: collection.name,
      matches: results.map((result) => ({
        description: result.description,
        id: result.id,
        input: result.input,
        output: result.output,
        responseSchema: result.response_schema,
        similarity: result.similarity,
        title: result.title,
      })),
    };
  }),

  update: scoped.update.handler(async ({ context, input }) => {
    const { collection, interaction } = await findOwnedInteraction(context, input.interactionId);
    const stored = { ...interaction, collectionId: collection.id };

    const { changes, embeddingText } = planEdit(stored, {
      ...input,
      description: input.description === undefined ? undefined : input.description.trim() || null,
    });

    const embedding =
      embeddingText === null ? null : await embedOrThrow(embeddingText, "interaction input");

    const updatedInteraction = await saveEdit(context.db, stored, { changes, embedding });

    if (!updatedInteraction) {
      throw new ORPCError("CONFLICT", {
        message: "This interaction changed while you were saving. Reload the page and try again.",
      });
    }

    return updatedInteraction;
  }),
};
