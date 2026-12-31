import type { Embed } from "loremllm";
import { MockProblemError } from "loremllm";

import { generateEmbeddings } from "../interaction/embedding-service.ts";
import { createLru } from "./lru.ts";

const MAX_CHARS = 8000;

/** Lowest similarity that matches by default. `text-embedding-3-small` scores lower than the local model. */
export const HOSTED_SEMANTIC_THRESHOLD = 0.4;

const vectors = createLru<number[]>(5000);

/** Embeds through the AI Gateway, once per text while this server lives. */
export const embedHosted: Embed = async (texts) => {
  const inputs = texts.map((text) => text.trim().slice(0, MAX_CHARS));
  const known = new Map<string, number[]>([["", []]]);

  for (const input of inputs) {
    const vector = vectors.get(input);

    if (vector !== undefined) {
      known.set(input, vector);
    }
  }

  const missing = [...new Set(inputs)].filter((input) => !known.has(input));

  if (missing.length > 0) {
    try {
      const embeddings = await generateEmbeddings(missing);

      for (const [index, input] of missing.entries()) {
        const vector = embeddings[index] ?? [];
        known.set(input, vector);
        vectors.set(input, vector);
      }
    } catch (error) {
      console.error("Failed to embed for a hosted mock:", error);
      throw new MockProblemError(
        "internal",
        "Matching by meaning is unavailable right now. Try again in a minute.",
      );
    }
  }

  return inputs.map((input) => known.get(input) ?? []);
};
