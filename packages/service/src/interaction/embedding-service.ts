import { embed, embedMany } from "ai";

const MODEL = "openai/text-embedding-3-small";

/**
 * Generate embedding for a single text using OpenAI
 */
export const generateEmbedding = async (text: string) => {
  if (!text || text.trim().length === 0) {
    throw new Error("Cannot generate embedding for empty text");
  }

  const { embedding } = await embed({
    model: MODEL,
    value: text,
  });

  return embedding;
};

/** Embeds several texts at once, none of them empty. */
export const generateEmbeddings = async (texts: string[]) => {
  const { embeddings } = await embedMany({ model: MODEL, values: texts });

  return embeddings;
};
