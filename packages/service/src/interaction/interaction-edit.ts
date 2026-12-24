import { and, eq, sql } from "@repo/db";
import type { Db } from "@repo/db/drizzle-client";
import { mockInteraction } from "@repo/db/drizzle-schema";

import { touchCollection } from "../collection/owned.ts";

// WARNING: never return `vector`: libsql cannot serialize a BLOB in RETURNING.
export const interactionReturning = {
  collectionId: mockInteraction.collectionId,
  createdAt: mockInteraction.createdAt,
  description: mockInteraction.description,
  id: mockInteraction.id,
  input: mockInteraction.input,
  output: mockInteraction.output,
  responseSchema: mockInteraction.responseSchema,
  title: mockInteraction.title,
  updatedAt: mockInteraction.updatedAt,
};

interface MatchingText {
  title?: string | null;
  description?: string | null;
  input: string;
}

/** The text an interaction is matched by: its stored vector is always the embedding of this. */
export const buildEmbeddingText = (interaction: MatchingText) =>
  `${interaction.title ?? ""} ${interaction.description ?? ""} ${interaction.input}`;

interface StoredInteraction {
  collectionId: string;
  description: string | null;
  id: string;
  input: string;
  output: string;
  title: string;
}

interface InteractionFields {
  description?: string | null;
  input?: string;
  output?: string;
  title?: string;
}

const changed = <T>(next: T | undefined, stored: T) => (next === stored ? undefined : next);

/** What saving `fields` over `stored` changes, and the text to embed when that moves the vector. */
export const planEdit = (stored: StoredInteraction, fields: InteractionFields) => {
  const description = changed(fields.description, stored.description);
  const input = changed(fields.input, stored.input);
  const title = changed(fields.title, stored.title);
  const movesVector = description !== undefined || input !== undefined || title !== undefined;

  return {
    changes: { description, input, output: changed(fields.output, stored.output), title },
    embeddingText: movesVector
      ? buildEmbeddingText({
          description: description === undefined ? stored.description : description,
          input: input ?? stored.input,
          title: title ?? stored.title,
        })
      : null,
  };
};

/** While this holds, a vector made from the text in `stored` is still the right one to save. */
export const isTextUnchanged = (
  stored: Pick<StoredInteraction, "description" | "id" | "input" | "title">,
) =>
  and(
    eq(mockInteraction.id, stored.id),
    sql`${mockInteraction.title} is ${stored.title}`,
    sql`${mockInteraction.description} is ${stored.description}`,
    sql`${mockInteraction.input} is ${stored.input}`,
  );

/**
 * Writes only the fields that changed, so an edit saved meanwhile keeps its own. With an
 * `embedding`, made from the text in `stored`, it writes only while that text is still the stored
 * one; `undefined` means it no longer is, or the interaction is gone.
 */
export const saveEdit = async (
  db: Db,
  stored: StoredInteraction,
  {
    changes,
    embedding,
  }: { changes: ReturnType<typeof planEdit>["changes"]; embedding: number[] | null },
) => {
  const now = new Date();

  return await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(mockInteraction)
      .set({ ...changes, updatedAt: now, vector: embedding ?? undefined })
      .where(embedding === null ? eq(mockInteraction.id, stored.id) : isTextUnchanged(stored))
      .returning(interactionReturning);

    if (saved) {
      await touchCollection(tx, stored.collectionId, now);
    }

    return saved;
  });
};
