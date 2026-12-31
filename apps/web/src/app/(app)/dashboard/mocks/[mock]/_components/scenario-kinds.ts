import { z } from "zod";

import type { Field, Json, JsonObject, Values } from "./fields.ts";
import { asText, DraftError, jsonObject, readFields, writeFields } from "./fields.ts";

interface ConditionKind {
  label: string;
  fields: readonly Field[];
  /** What a new one starts with. */
  initial: Values;
  read: (value: Json) => Values;
  write: (values: Values) => Json;
}

const regexSource = z.object({ flags: z.string().default(""), regex: z.string() });

const TEXT_MATCH: readonly Field[] = [
  {
    label: "Match",
    name: "how",
    options: [
      { label: "contains", value: "contains" },
      { label: "matches RegExp", value: "regex" },
    ],
    type: "select",
  },
  { label: "Text", name: "text", placeholder: "refund", type: "text" },
  {
    label: "Flags",
    name: "flags",
    optional: true,
    placeholder: "i",
    shownWhen: { field: "how", is: "regex" },
    type: "text",
  },
];

const textMatch = (label: string) => {
  const kind: ConditionKind = {
    fields: TEXT_MATCH,
    initial: { flags: "", how: "contains", text: "" },
    label,
    read: (value) => {
      const { data, success } = regexSource.safeParse(value);

      return success
        ? { flags: data.flags, how: "regex", text: data.regex }
        : { flags: "", how: "contains", text: asText(value) };
    },
    write: ({ flags = "", how, text = "" }) => {
      if (text === "") {
        throw new DraftError(`${label} needs some text to look for`);
      }

      if (how !== "regex") {
        return text;
      }

      const regex: JsonObject = { regex: text };

      return flags === "" ? regex : { ...regex, flags };
    },
  };

  return kind;
};

const single = (label: string, field: Field) => {
  const kind: ConditionKind = {
    fields: [field],
    initial: { [field.name]: "" },
    label,
    read: (value) => readFields([field], { [field.name]: value }),
    write: (values) => writeFields([field], values)[field.name] ?? "",
  };

  return kind;
};

const SEMANTIC: readonly Field[] = [
  { label: "Meaning", name: "text", placeholder: "asks for their money back", type: "text" },
  {
    label: "Lowest similarity",
    name: "threshold",
    optional: true,
    placeholder: "0.5",
    type: "number",
  },
];

const TOOL_RESULT: readonly Field[] = [
  { label: "Tool", name: "name", placeholder: "lookupOrder", type: "text" },
  { label: "Result has", name: "output", optional: true, placeholder: "any", type: "json" },
];

const HEADER: readonly Field[] = [
  { label: "Name", name: "name", placeholder: "x-tenant", type: "text" },
  { label: "Value", name: "value", type: "text" },
];

const SCHEMA: Field = {
  label: "Schema name",
  name: "name",
  optional: true,
  placeholder: "any",
  type: "text",
};

const shorthand = (fields: readonly Field[], key: string, label: string) => {
  const kind: ConditionKind = {
    fields,
    initial: readFields(fields, {}),
    label,
    read: (value) => readFields(fields, jsonObject.safeParse(value).data ?? { [key]: value }),
    write: (values) => {
      const written = writeFields(fields, values);

      return Object.keys(written).length === 1 ? (written[key] ?? written) : written;
    },
  };

  return kind;
};

/** The conditions the form can edit, by their name in `when`. */
export const CONDITION_KINDS = {
  endpoint: {
    ...single("Format", {
      label: "Format",
      name: "endpoint",
      options: [
        { label: "OpenAI chat completions", value: "openai-chat" },
        { label: "OpenAI responses", value: "openai-responses" },
        { label: "Anthropic messages", value: "anthropic-messages" },
        { label: "AI SDK UI", value: "ai-sdk-ui" },
        { label: "eve", value: "eve" },
      ],
      type: "select",
    }),
    initial: { endpoint: "openai-chat" },
  },
  header: {
    fields: HEADER,
    initial: { name: "", value: "" },
    label: "Header",
    read: (value) => {
      const [[name, header] = ["", ""]] = Object.entries(jsonObject.catch({}).parse(value));

      return { name, value: asText(header) };
    },
    write: ({ name = "", value = "" }) => ({ [name]: value }),
  },
  model: textMatch("Model"),
  prompt: textMatch("Prompt"),
  schema: {
    fields: [SCHEMA],
    initial: { name: "" },
    label: "Asks for structured output",
    read: (value) => ({ name: value === true ? "" : asText(value) }),
    write: ({ name = "" }) => name || true,
  },
  semantic: shorthand(SEMANTIC, "text", "Meaning"),
  system: textMatch("System prompt"),
  toolResult: shorthand(TOOL_RESULT, "name", "Tool result"),
  tools: single("Offers tools", {
    label: "Tools",
    name: "tools",
    placeholder: "lookupOrder, refund",
    type: "list",
  }),
  turn: single("Turn", { label: "Turn", name: "turn", placeholder: "1", type: "number" }),
} satisfies Record<string, ConditionKind>;

export type ConditionName = keyof typeof CONDITION_KINDS;

/** Whether the form has inputs for this condition. */
export const isConditionName = (name: string): name is ConditionName =>
  Object.hasOwn(CONDITION_KINDS, name);

interface PartKind {
  label: string;
  fields: readonly Field[];
  initial: Values;
}

const LONG_TEXT: Field = { label: "Text", name: "text", type: "long" };

/** The reply parts the form can edit, by their `type`. */
export const PART_KINDS = {
  delay: {
    fields: [{ label: "Milliseconds", name: "ms", type: "number" }],
    initial: { ms: "1000" },
    label: "Wait",
  },
  error: {
    fields: [
      { label: "Status", name: "status", type: "number" },
      { label: "Message", name: "message", optional: true, type: "text" },
      {
        label: "Retry after (seconds)",
        name: "retryAfter",
        optional: true,
        type: "number",
      },
    ],
    initial: { status: "429" },
    label: "Error",
  },
  fault: {
    fields: [
      {
        label: "What goes wrong",
        name: "fault",
        options: [
          { label: "The connection is cut", value: "abort" },
          { label: "The connection hangs", value: "timeout" },
          { label: "A chunk is malformed", value: "malformed" },
        ],
        type: "select",
      },
      { label: "After chunks", name: "afterChunks", optional: true, type: "number" },
      {
        label: "Hangs for (ms)",
        name: "afterMs",
        optional: true,
        shownWhen: { field: "fault", is: "timeout" },
        type: "number",
      },
    ],
    initial: { fault: "abort" },
    label: "Fault",
  },
  finish: {
    fields: [
      {
        label: "Reason",
        name: "reason",
        options: [
          { label: "stop", value: "stop" },
          { label: "length", value: "length" },
          { label: "tool-calls", value: "tool-calls" },
          { label: "content-filter", value: "content-filter" },
        ],
        type: "select",
      },
    ],
    initial: { reason: "length" },
    label: "Finish reason",
  },
  json: {
    fields: [{ label: "Value", name: "value", type: "json" }],
    initial: { value: "{}" },
    label: "Structured output",
  },
  lorem: {
    fields: [
      { label: "Words", name: "words", optional: true, placeholder: "20-40", type: "range" },
      { label: "Sentences", name: "sentences", optional: true, placeholder: "2-4", type: "range" },
      { label: "Paragraphs", name: "paragraphs", optional: true, placeholder: "1", type: "range" },
    ],
    initial: { sentences: "2-4" },
    label: "Lorem ipsum",
  },
  markdown: {
    fields: [{ ...LONG_TEXT, label: "Markdown" }],
    initial: { text: "" },
    label: "Markdown",
  },
  reasoning: { fields: [LONG_TEXT], initial: { text: "" }, label: "Reasoning" },
  source: {
    fields: [
      { label: "URL", name: "url", placeholder: "https://example.com", type: "text" },
      { label: "Title", name: "title", optional: true, type: "text" },
    ],
    initial: { url: "" },
    label: "Source",
  },
  text: { fields: [LONG_TEXT], initial: { text: "" }, label: "Text" },
  "tool-call": {
    fields: [
      { label: "Tool", name: "toolName", placeholder: "lookupOrder", type: "text" },
      { label: "Input", name: "input", type: "json" },
      {
        label: "Result (AI SDK and eve only)",
        name: "output",
        optional: true,
        placeholder: "None: the client runs the tool",
        type: "json",
      },
    ],
    initial: { input: "{}", toolName: "" },
    label: "Tool call",
  },
} satisfies Record<string, PartKind>;

export type PartName = keyof typeof PART_KINDS;

/** Whether the form has inputs for this kind of part. */
export const isPartName = (name: string): name is PartName => Object.hasOwn(PART_KINDS, name);

export const writePart = (kind: PartName, values: Values) =>
  ({ type: kind, ...writeFields(PART_KINDS[kind].fields, values) }) satisfies JsonObject;

export const readPart = (kind: PartName, value: JsonObject) =>
  readFields(PART_KINDS[kind].fields, value);
