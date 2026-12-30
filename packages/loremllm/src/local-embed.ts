import type { Embed } from "./match.ts";

const MODEL = "Xenova/all-MiniLM-L6-v2";

const loadExtractor = async () => {
  let transformers: typeof import("@huggingface/transformers");

  try {
    transformers = await import("@huggingface/transformers");
  } catch (error) {
    throw new Error(
      "Matching by meaning needs @huggingface/transformers to run on this machine. Add it to your project, or pass your own `embed`.",
      { cause: error },
    );
  }

  return await transformers.pipeline("feature-extraction", MODEL, { dtype: "q8" });
};

let extractor: ReturnType<typeof loadExtractor> | undefined;

/**
 * Embeds with a small model on this machine's CPU. The model downloads the first time and is cached
 * after that.
 */
export const embedLocally: Embed = async (texts) => {
  extractor ??= loadExtractor();
  let extract: Awaited<typeof extractor>;

  try {
    extract = await extractor;
  } catch (error) {
    extractor = undefined;

    throw error;
  }

  const output = await extract(texts, { normalize: true, pooling: "mean" });
  const [, size = 0] = output.dims;
  const values = Array.from(output.data, Number);

  return texts.map((_text, index) => values.slice(index * size, (index + 1) * size));
};
