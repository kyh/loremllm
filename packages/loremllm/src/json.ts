import { z } from "zod";

import type { JsonObject, JsonValue } from "./types.ts";

export const jsonValue: z.ZodType<JsonValue> = z.json();

export const jsonObject: z.ZodType<JsonObject> = z.record(z.string(), z.json());

export const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON a string holds, or undefined when it holds none. */
export const parseJson = (value: string) => {
  let parsed: JsonValue | undefined;

  try {
    parsed = jsonValue.parse(JSON.parse(value));
  } catch {
    parsed = undefined;
  }

  return parsed;
};

/** The fields that have a value. */
export const defined = (fields: Record<string, JsonValue | undefined>) => {
  const kept: JsonObject = {};

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      kept[key] = value;
    }
  }

  return kept;
};

/** Whether `actual` has everything `expected` does. Objects may have more; arrays may not. */
export const matchesPartially: (actual: JsonValue | undefined, expected: JsonValue) => boolean = (
  actual,
  expected,
) => {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matchesPartially(actual[index], item))
    );
  }

  if (isJsonObject(expected)) {
    return (
      isJsonObject(actual) &&
      Object.entries(expected).every(([key, value]) => matchesPartially(actual[key], value))
    );
  }

  return actual === expected;
};
