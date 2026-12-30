import { z } from "zod";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface JsonObject {
  [key: string]: JsonValue;
}

export const jsonValue: z.ZodType<JsonValue> = z.json();

export const isString = (value: unknown): value is string => typeof value === "string";

export const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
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

/** The same value with every string in it passed through `change`. */
export const mapStrings: (value: JsonValue, change: (text: string) => string) => JsonValue = (
  value,
  change,
) => {
  if (isString(value)) {
    return change(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => mapStrings(item, change));
  }

  return isJsonObject(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, mapStrings(item, change)]),
      )
    : value;
};

/** Replaces what a path such as `metadata.userId` or `messages.*.name` points at. Undefined removes it. */
export const replacePath: (
  value: JsonValue,
  path: string[],
  replacement: JsonValue | undefined,
) => JsonValue | undefined = (value, [segment, ...rest], replacement) => {
  if (segment === undefined) {
    return replacement;
  }

  const replaceIn = (key: string, item: JsonValue) =>
    segment === "*" || segment === key ? replacePath(item, rest, replacement) : item;

  if (Array.isArray(value)) {
    return value.flatMap((item, index) => {
      const replaced = replaceIn(String(index), item);

      return replaced === undefined ? [] : [replaced];
    });
  }

  if (!isJsonObject(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const replaced = replaceIn(key, item);

      return replaced === undefined ? [] : [[key, replaced]];
    }),
  );
};

const sortKeys: (value: JsonValue) => JsonValue = (value) => {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }

  return isJsonObject(value)
    ? Object.fromEntries(
        Object.keys(value)
          .toSorted()
          .map((key) => [key, sortKeys(value[key] ?? null)]),
      )
    : value;
};

/** JSON that comes out the same whatever order the keys were in. */
export const canonicalJson = (value: JsonValue) => JSON.stringify(sortKeys(value));

const fieldsOf = (value: JsonValue | undefined) =>
  Array.isArray(value) || isJsonObject(value)
    ? new Map<string, JsonValue>(Object.entries(value))
    : undefined;

/** The path of the first place two values differ, or undefined when they don't. */
export const firstDifference: (
  left: JsonValue | undefined,
  right: JsonValue | undefined,
  path?: string,
) => string | undefined = (left, right, path = "") => {
  const [leftFields, rightFields] = [fieldsOf(left), fieldsOf(right)];

  if (leftFields === undefined || rightFields === undefined) {
    return canonicalJson(left ?? null) === canonicalJson(right ?? null) ? undefined : path;
  }

  return [...new Set([...leftFields.keys(), ...rightFields.keys()])]
    .values()
    .map((key) =>
      firstDifference(
        leftFields.get(key),
        rightFields.get(key),
        path === "" ? key : `${path}.${key}`,
      ),
    )
    .find((found) => found !== undefined);
};
