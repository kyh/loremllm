import { z } from "zod";

import { parseBody } from "../request.ts";
import { isNumber, isString } from "../guards.ts";
import { createRandom } from "../random.ts";
import type { JsonValue } from "../types.ts";
import { estimateTokens } from "../usage.ts";

const LARGE = 3072;
const SMALL = 1536;

const embeddingsBody = z.object({
  dimensions: z.int().min(1).max(LARGE).optional(),
  encoding_format: z.enum(["base64", "float"]).default("float"),
  input: z.union([
    z.string(),
    z.array(z.string()).min(1),
    z.array(z.number()).min(1),
    z.array(z.array(z.number())).min(1),
  ]),
  model: z.string(),
});

const vectorOf = (input: string, dimensions: number) => {
  const random = createRandom(input);
  const values = Array.from({ length: dimensions }, () => random.next() - 0.5);
  const size = Math.hypot(...values);

  return values.map((value) => value / size);
};

const toBase64 = (values: number[]) => {
  const bytes = new Uint8Array(new Float32Array(values).buffer);

  return btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));
};

const inputsOf = (input: z.infer<typeof embeddingsBody>["input"]) => {
  if (isString(input)) {
    return [input];
  }

  const tokens = input.every((item) => isNumber(item));

  return tokens
    ? [JSON.stringify(input)]
    : input.map((item) => (isString(item) ? item : JSON.stringify(item)));
};

/** Unit vectors made from the text itself: the same input always gets the same one. */
export const answerEmbeddings = (body: JsonValue) => {
  const { dimensions, encoding_format, input, model } = parseBody(embeddingsBody, body);
  const inputs = inputsOf(input);
  const length = dimensions ?? (model.includes("large") ? LARGE : SMALL);
  let tokens = 0;

  const data = inputs.map((item, index) => {
    const vector = vectorOf(item, length);
    tokens += estimateTokens(item);

    return {
      embedding: encoding_format === "base64" ? toBase64(vector) : vector,
      index,
      object: "embedding",
    };
  });

  return { data, model, object: "list", usage: { prompt_tokens: tokens, total_tokens: tokens } };
};
