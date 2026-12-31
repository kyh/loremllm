import { z } from "zod";

export const jsonValue = z.json();

export const jsonObject = z.record(z.string(), jsonValue);

export type Json = z.infer<typeof jsonValue>;

export type JsonObject = z.infer<typeof jsonObject>;

/** The value as text: a string as it is, anything else as JSON. */
export const asText = (value: Json) => z.string().safeParse(value).data ?? JSON.stringify(value);

/** What the inputs of one condition or reply part hold. Every input is text until it's written. */
export type Values = Record<string, string>;

/** One input of a condition or a reply part. */
export interface Field {
  name: string;
  label: string;
  /** `range` takes `3` or `2-4`. `list` takes names with commas between them. */
  type: "json" | "list" | "long" | "number" | "range" | "select" | "text";
  options?: readonly { label: string; value: string }[];
  optional?: true;
  placeholder?: string;
  /** Only shown, and only written, while another field has this value. */
  shownWhen?: { field: string; is: string };
}

/** Why a draft can't be written as JSON, in words for the person editing it. */
export class DraftError extends Error {
  override name = "DraftError";
}

export const parseJson = (text: string, label: string) => {
  try {
    return jsonValue.parse(JSON.parse(text));
  } catch {
    throw new DraftError(`${label} isn't valid JSON`);
  }
};

const parseNumber = (text: string, label: string) => {
  const number = Number(text);

  if (text.trim() === "" || !Number.isFinite(number)) {
    throw new DraftError(`${label} must be a number`);
  }

  return number;
};

const RANGE = /^(?<from>\d+(?:\.\d+)?)\s*-\s*(?<to>\d+(?:\.\d+)?)$/u;

const parseRange = (text: string, label: string) => {
  const { from, to } = RANGE.exec(text.trim())?.groups ?? {};

  return from === undefined || to === undefined
    ? parseNumber(text, label)
    : [Number(from), Number(to)];
};

const writeField: (field: Field, text: string) => Json = (field, text) => {
  switch (field.type) {
    case "json": {
      return parseJson(text, field.label);
    }

    case "list": {
      return text
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
    }

    case "number": {
      return parseNumber(text, field.label);
    }

    case "range": {
      return parseRange(text, field.label);
    }

    case "long":
    case "select":
    case "text": {
      return text;
    }

    default: {
      return field.type satisfies never;
    }
  }
};

const readField = (field: Field, value: Json) => {
  switch (field.type) {
    case "json": {
      return JSON.stringify(value, null, 2);
    }

    case "list": {
      return Array.isArray(value) ? value.map(asText).join(", ") : asText(value);
    }

    case "range": {
      return Array.isArray(value) ? value.map(asText).join("-") : asText(value);
    }

    case "long":
    case "number":
    case "select":
    case "text": {
      return asText(value);
    }

    default: {
      return field.type satisfies never;
    }
  }
};

export const isShown = ({ shownWhen }: Field, values: Values) =>
  shownWhen === undefined || values[shownWhen.field] === shownWhen.is;

/** The JSON of a group of inputs. An optional one left empty is left out. */
export const writeFields = (fields: readonly Field[], values: Values) => {
  const written: JsonObject = {};

  for (const field of fields) {
    const text = values[field.name] ?? "";

    if (isShown(field, values) && !(field.optional === true && text === "")) {
      written[field.name] = writeField(field, text);
    }
  }

  return written;
};

export const readFields = (fields: readonly Field[], value: JsonObject) => {
  const values: Values = {};

  for (const field of fields) {
    const found = value[field.name];
    values[field.name] = found === undefined ? "" : readField(field, found);
  }

  return values;
};
