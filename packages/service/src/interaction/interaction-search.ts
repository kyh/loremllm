import { sql } from "@repo/db";
import type { Db } from "@repo/db/drizzle-client";
import { z } from "zod";

const interactionMatchRow = z.object({
  description: z.string().nullable(),
  id: z.string(),
  input: z.string(),
  output: z.string(),
  response_schema: z.string(),
  similarity: z.number(),
  title: z.string().nullable(),
});

/**
 * The interactions of a collection nearest to `embedding` by cosine similarity, best first.
 * An interaction with no stored vector never matches.
 */
export const findSimilarInteractions = async (
  db: Db,
  search: { collectionId: string; embedding: number[]; limit: number },
) => {
  const queryVector = sql`vector32(${JSON.stringify(search.embedding)})`;

  const resultSet = await db.run(sql`
      SELECT
        id,
        title,
        description,
        input,
        output,
        response_schema,
        1 - vector_distance_cos(vector, ${queryVector}) as similarity
      FROM mock_interaction
      WHERE collection_id = ${search.collectionId}
        AND vector IS NOT NULL
      ORDER BY vector_distance_cos(vector, ${queryVector})
      LIMIT ${search.limit}
    `);

  return z.array(interactionMatchRow).parse(resultSet.rows);
};
