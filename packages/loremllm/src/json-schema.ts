import { Validator } from "@cfworker/json-schema";

import { isNumber, isString } from "./guards.ts";
import { isJsonObject } from "./json.ts";
import { generateLorem } from "./lorem.ts";
import type { Random } from "./random.ts";
import type { JsonObject, JsonValue } from "./types.ts";

const MAX_DEPTH = 12;

const numberOf = (value: JsonValue | undefined) => (isNumber(value) ? value : undefined);

const listOf = (value: JsonValue | undefined) => (Array.isArray(value) ? value : undefined);

const objectOf = (value: JsonValue | undefined) => (isJsonObject(value) ? value : undefined);

const hex = (length: number, random: Random) =>
  Array.from({ length }, () => random.between(0, 15).toString(16)).join("");

const pad = (value: number) => String(value).padStart(2, "0");

const day = (random: Random) => `2025-${pad(random.between(1, 12))}-${pad(random.between(1, 28))}`;

const clock = (random: Random) =>
  `${pad(random.between(0, 23))}:${pad(random.between(0, 59))}:${pad(random.between(0, 59))}Z`;

const word = (random: Random) => generateLorem({ words: 1 }, random);

const FORMATS = new Map<string, (random: Random) => string>([
  ["date", day],
  ["date-time", (random) => `${day(random)}T${clock(random)}`],
  ["duration", (random) => `PT${random.between(1, 59)}M`],
  ["email", (random) => `${word(random)}.${word(random)}@example.com`],
  ["hostname", (random) => `${word(random)}.example.com`],
  ["ipv4", (random) => `192.0.2.${random.between(1, 254)}`],
  ["ipv6", (random) => `2001:db8::${hex(4, random)}`],
  ["time", clock],
  ["uri", (random) => `https://example.com/${word(random)}`],
  ["url", (random) => `https://example.com/${word(random)}`],
  [
    "uuid",
    (random) =>
      `${hex(8, random)}-${hex(4, random)}-4${hex(3, random)}-a${hex(3, random)}-${hex(12, random)}`,
  ],
]);

const sampleString = (schema: JsonObject, random: Random) => {
  const format = isString(schema.format) ? FORMATS.get(schema.format) : undefined;

  if (format !== undefined) {
    return format(random);
  }

  const min = numberOf(schema.minLength) ?? 0;
  const max = numberOf(schema.maxLength) ?? Math.max(min, 80);
  let value = generateLorem({ words: [2, 4] }, random);

  while (value.length < min) {
    value = `${value} ${word(random)}`;
  }

  return value.slice(0, max);
};

const sampleNumber = (schema: JsonObject, random: Random, whole: boolean) => {
  const step = numberOf(schema.multipleOf) ?? (whole ? 1 : 0.01);
  const above = numberOf(schema.exclusiveMinimum);
  const below = numberOf(schema.exclusiveMaximum);
  const lowest = numberOf(schema.minimum) ?? (above === undefined ? undefined : above + step);
  const highest = numberOf(schema.maximum) ?? (below === undefined ? undefined : below - step);
  const min = lowest ?? Math.min(1, highest ?? 1);
  const max = highest ?? min + 99;
  const steps = random.between(Math.ceil(min / step), Math.floor(max / step));

  return Number((steps * step).toFixed(6));
};

const resolvePointer = (root: JsonObject, reference: string) => {
  let found: JsonValue | undefined = reference.startsWith("#") ? root : undefined;

  for (const segment of reference.slice(1).split("/").filter(Boolean)) {
    found =
      objectOf(found)?.[decodeURIComponent(segment).replaceAll("~1", "/").replaceAll("~0", "~")];
  }

  return objectOf(found);
};

const typeOf = (schema: JsonObject) => {
  const type = listOf(schema.type)?.find((item) => item !== "null") ?? schema.type;

  if (isString(type)) {
    return type;
  }

  return schema.properties === undefined ? undefined : "object";
};

/** A value that fits `schema`: required and listed fields filled, enums, formats and bounds respected. */
export const sampleSchema = (root: JsonObject, random: Random) => {
  const sampleObject = (schema: JsonObject, depth: number) => {
    const required = new Set(listOf(schema.required));
    const value: JsonObject = {};

    for (const [key, property] of Object.entries(objectOf(schema.properties) ?? {})) {
      if (required.has(key) || depth < 3) {
        value[key] = sample(property, depth + 1);
      }
    }

    return value;
  };

  const sampleArray = (schema: JsonObject, depth: number) => {
    const prefix = listOf(schema.prefixItems);

    if (prefix !== undefined) {
      return prefix.map((item) => sample(item, depth + 1));
    }

    const min = numberOf(schema.minItems) ?? (depth > 3 ? 0 : 1);
    const max = Math.max(min, Math.min(numberOf(schema.maxItems) ?? min + 2, min + 2));

    return Array.from({ length: random.between(min, max) }, () =>
      sample(schema.items ?? { type: "string" }, depth + 1),
    );
  };

  const sampleAll = ({ allOf: _allOf, ...rest }: JsonObject, all: JsonValue[], depth: number) => {
    const merged: JsonObject = {};

    for (const part of [rest, ...all]) {
      Object.assign(merged, objectOf(sample(part, depth + 1)));
    }

    return merged;
  };

  const sample: (input: JsonValue, depth: number) => JsonValue = (input, depth) => {
    const schema = objectOf(input);

    if (schema === undefined || depth > MAX_DEPTH) {
      return null;
    }

    if (isString(schema.$ref)) {
      return sample(resolvePointer(root, schema.$ref) ?? null, depth + 1);
    }

    const options = schema.const === undefined ? listOf(schema.enum) : [schema.const];

    if (options !== undefined) {
      return random.pick(options) ?? null;
    }

    const branches = listOf(schema.anyOf) ?? listOf(schema.oneOf);

    if (branches !== undefined) {
      const real = branches.filter((branch) => objectOf(branch)?.type !== "null");
      const nullable = depth > 4 && real.length < branches.length;

      return nullable ? null : sample(random.pick(real) ?? null, depth + 1);
    }

    const all = listOf(schema.allOf);

    if (all !== undefined) {
      return sampleAll(schema, all, depth);
    }

    switch (typeOf(schema)) {
      case "array": {
        return sampleArray(schema, depth);
      }

      case "boolean": {
        return random.next() < 0.5;
      }

      case "integer":
      case "number": {
        return sampleNumber(schema, random, typeOf(schema) === "integer");
      }

      case "object": {
        return sampleObject(schema, depth);
      }

      case "string": {
        return sampleString(schema, random);
      }

      default: {
        return null;
      }
    }
  };

  return sample(root, 0);
};

/** Why `value` doesn't fit `schema`, or undefined when it does. */
export const schemaMismatch = (value: JsonValue, schema: JsonObject) => {
  const { errors, valid } = new Validator(schema, "2020-12", false).validate(value);
  const last = errors.at(-1);

  return valid || last === undefined ? undefined : `${last.instanceLocation}: ${last.error}`;
};
