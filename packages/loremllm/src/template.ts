import { isString } from "./guards.ts";
import { isJsonObject } from "./json.ts";
import { MockProblemError } from "./problem.ts";
import { createRandom } from "./random.ts";
import type { JsonObject, JsonValue, Reply, ReplyContext } from "./types.ts";

const PLACEHOLDER = /\{\{\s*(?<path>[\w$.-]+)\s*\}\}/gu;
const WHOLE = /^\{\{\s*(?<path>[\w$.-]+)\s*\}\}$/u;

const SEEDED_FROM = 2 ** 31;

/** Counts the text placeholders add to a reply, and throws once it's more than `max`. */
const createMeter = (max: number) => {
  let added = 0;

  return (size: number) => {
    added += size;

    if (added > max) {
      throw new MockProblemError(
        "internal",
        `The reply's placeholders grow it past ${max} characters.`,
      );
    }
  };
};

const readStep = (value: JsonValue | undefined, segment: string) => {
  if (Array.isArray(value)) {
    return value[Number(segment)];
  }

  return isJsonObject(value) && Object.hasOwn(value, segment) ? value[segment] : undefined;
};

const readPath = (root: JsonValue, path: string[]) => {
  let found: JsonValue | undefined = root;

  for (const segment of path) {
    found = readStep(found, segment);
  }

  return found;
};

const loadFaker = async () => {
  try {
    return await import("@faker-js/faker");
  } catch (error) {
    throw new Error("A {{faker…}} template needs @faker-js/faker. Add it to your project.", {
      cause: error,
    });
  }
};

const createFakerReader = async (seed: string) => {
  const { Faker, en } = await loadFaker();
  const faker = new Faker({ locale: en, seed: createRandom(seed).between(0, SEEDED_FROM) });

  return (path: string) => {
    let value: string | undefined;

    try {
      value = faker.helpers.fake(`{{${path}}}`);
    } catch {
      value = undefined;
    }

    return value;
  };
};

const matchFields = (match: RegExpExecArray | undefined) => {
  const fields: JsonObject = { groups: { ...match?.groups } };

  for (const [index, group] of (match ?? []).entries()) {
    fields[index] = group;
  }

  return fields;
};

const usesFaker = (reply: Reply) => JSON.stringify([reply]).includes("faker.");

/**
 * A function that fills `{{path}}` placeholders in a reply's strings from the request. A string
 * that is one whole placeholder takes the type of what it names. An unknown path is left as it is.
 */
export const createTemplater = async (reply: Reply, context: ReplyContext, maxChars: number) => {
  const measure = createMeter(maxChars);
  const fake = usesFaker(reply) ? await createFakerReader(context.seed) : undefined;

  const fields: JsonObject = {
    headers: context.headers,
    lastUserMessage: context.lastUserMessage,
    match: matchFields(context.match),
    metadata: context.metadata,
    model: context.model,
    toolResults: context.toolResults,
    turn: context.turn,
  };

  const read = (path: string) =>
    path.startsWith("faker.")
      ? fake?.(path.slice("faker.".length))
      : readPath(fields, path.split("."));

  const fillText = (text: string) =>
    text.replaceAll(PLACEHOLDER, (placeholder: string, path: string) => {
      const found = read(path);

      if (found === undefined) {
        return placeholder;
      }

      const filled = isString(found) ? found : JSON.stringify(found);
      measure(filled.length);

      return filled;
    });

  const fillValue: (input: JsonValue) => JsonValue = (input) => {
    if (isString(input)) {
      const path = WHOLE.exec(input)?.groups?.path;

      if (path === undefined) {
        return fillText(input);
      }

      const found = read(path) ?? input;
      measure(isString(found) ? found.length : JSON.stringify(found).length);

      return found;
    }

    if (Array.isArray(input)) {
      return input.map(fillValue);
    }

    if (isJsonObject(input)) {
      return Object.fromEntries(Object.entries(input).map(([key, item]) => [key, fillValue(item)]));
    }

    return input;
  };

  return { fillText, fillValue };
};
