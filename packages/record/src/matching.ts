import { createHash } from "node:crypto";

import { canonicalJson, isJsonObject, isString, replacePath, mapStrings } from "./json.ts";
import type { JsonObject, JsonValue } from "./json.ts";
import type { Exchange, RecordedRequest, RecordedResponse } from "./recording.ts";

/** A RegExp for text anywhere, or a path in the body such as `metadata.requestId`. `*` is any key. */
export type Rule = RegExp | string;

/** Stands in for a URL path in a recorded MCP message. */
export const MCP_PATH = "mcp";

const REDACTED = "[redacted]";

const SECRETS = [
  /\bsk-[\w-]{16,}/gu,
  /\bAIza[\w-]{30,}/gu,
  /\bgh[opsur]_\w{30,}/gu,
  /\bgithub_pat_\w{30,}/gu,
  /\bAKIA[A-Z0-9]{16}\b/gu,
  /\bxox[abprs]-[\w-]{10,}/gu,
];

const everywhere = (pattern: RegExp) =>
  new RegExp(pattern.source, [...new Set(`${pattern.flags.replace("y", "")}g`)].join(""));

const splitRules = (rules: Rule[]) => ({
  paths: rules.flatMap((rule) => (isString(rule) ? [rule.split(".")] : [])),
  patterns: rules.flatMap((rule) => (rule instanceof RegExp ? [everywhere(rule)] : [])),
});

const replaceAll = (text: string, patterns: RegExp[], replacement: string) => {
  let replaced = text;

  for (const pattern of patterns) {
    replaced = replaced.replaceAll(pattern, replacement);
  }

  return replaced;
};

const applyPaths = (body: JsonValue, paths: string[][], replacement?: JsonValue) => {
  let changed = body;

  for (const path of paths) {
    changed = replacePath(changed, path, replacement) ?? null;
  }

  return changed;
};

/** Takes secrets out of what is about to be saved. */
export const createRedactor = (rules: Rule[] = []) => {
  const { paths, patterns } = splitRules([...SECRETS, ...rules]);

  const redactText = (text: string) => replaceAll(text, patterns, REDACTED);

  const redactBody = (body: JsonValue) => mapStrings(applyPaths(body, paths, REDACTED), redactText);

  const redactContent = (content: RecordedResponse["content"]) => {
    switch (content.type) {
      case "json": {
        return { ...content, value: redactBody(content.value) };
      }

      case "text": {
        return { ...content, text: redactText(content.text) };
      }

      case "events": {
        return {
          ...content,
          events: content.events.map(({ atMs, data }) => ({ atMs, data: redactText(data) })),
        };
      }

      case "bytes": {
        return content;
      }

      default: {
        const _exhaustive: never = content;

        return _exhaustive;
      }
    }
  };

  return {
    request: (request: RecordedRequest) =>
      ({
        ...request,
        body: redactBody(request.body),
        path: redactText(request.path),
      }) satisfies RecordedRequest,
    response: (response: RecordedResponse) =>
      ({ ...response, content: redactContent(response.content) }) satisfies RecordedResponse,
  };
};

const UNREAD_FIELDS = [
  "metadata",
  "prompt_cache_key",
  "safety_identifier",
  "service_tier",
  "store",
  "user",
];

const ID_FIELDS = new Set(["call_id", "id", "tool_call_id", "tool_use_id"]);

const conversationItems = (body: JsonValue) => {
  const items = isJsonObject(body) ? (body.messages ?? body.input) : undefined;

  return Array.isArray(items) ? items : [];
};

// WARNING: only the ids of messages, calls and content blocks are renamed. An `id` inside a tool's own input or result is data, and two of them are two requests.
const createIdNamer = () => {
  const names = new Map<string, string>();

  const nameOf = (id: string) => {
    const name = names.get(id) ?? `id-${String(names.size + 1)}`;
    names.set(id, name);

    return name;
  };

  const renameOwn = (item: JsonObject) => {
    const renamed: JsonObject = {};

    for (const [key, value] of Object.entries(item)) {
      renamed[key] = ID_FIELDS.has(key) && isString(value) ? nameOf(value) : value;
    }

    return renamed;
  };

  return (item: JsonValue) => {
    if (!isJsonObject(item)) {
      return item;
    }

    const renamed = renameOwn(item);

    for (const field of ["content", "tool_calls"]) {
      const nested = renamed[field];

      if (Array.isArray(nested)) {
        renamed[field] = nested.map((part) => (isJsonObject(part) ? renameOwn(part) : part));
      }
    }

    return renamed;
  };
};

/** What a request is compared by: its path and body, less what doesn't change the answer. */
export const createComparer = (ignore: Rule[] = []) => {
  const { paths, patterns } = splitRules(ignore);
  const ignored = [...UNREAD_FIELDS.map((field) => [field]), ...paths];

  const compared = (request: RecordedRequest) => {
    const body = mapStrings(applyPaths(request.body, ignored), (text) =>
      replaceAll(text, patterns, ""),
    );

    const items = conversationItems(body);

    if (!isJsonObject(body) || items.length === 0) {
      return body;
    }

    const field = body.messages === undefined ? "input" : "messages";

    return { ...body, [field]: items.map(createIdNamer()) };
  };

  return {
    compared,
    keyOf: (request: RecordedRequest) =>
      canonicalJson([request.method, request.path, compared(request)]),
  };
};

const textOf = (content: JsonValue | undefined) => {
  if (isString(content)) {
    return content;
  }

  return Array.isArray(content)
    ? content.map((part) => (isJsonObject(part) && isString(part.text) ? part.text : "")).join(" ")
    : "";
};

const openingOf = (body: JsonValue) => {
  const items = conversationItems(body);
  const first = items.findIndex((item) => isJsonObject(item) && item.role === "user");
  const opening = items[first];

  if (!isJsonObject(body)) {
    return { context: body, text: "" };
  }

  if (isJsonObject(opening)) {
    const system = body.system ?? body.instructions ?? null;

    return { context: [system, ...items.slice(0, first + 1)], text: textOf(opening.content) };
  }

  return { context: body, text: isString(body.input) ? body.input : "" };
};

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .slice(0, 40)
    .replaceAll(/^-+|-+$/gu, "");

/**
 * The file a conversation is kept in, named after how it opens. `body` is the compared one, so what
 * is ignored doesn't start a new file.
 */
export const conversationFile = (path: string, body: JsonValue) => {
  if (path === MCP_PATH) {
    return "mcp.json";
  }

  const { context, text } = openingOf(body);
  const words = slugify(text);
  const name = words === "" ? slugify(path) : words;
  const opening = canonicalJson([path, context]);
  const hash = createHash("sha256").update(opening).digest("hex");

  return `${name}-${hash.slice(0, 8)}.json`;
};

/** The `previous_response_id` a request continues from. */
export const previousResponseOf = ({ body }: RecordedRequest) =>
  isJsonObject(body) && isString(body.previous_response_id) ? body.previous_response_id : undefined;

export const answeredWith = ({ response: { content } }: Exchange, id: string) =>
  content.type === "json"
    ? isJsonObject(content.value) && content.value.id === id
    : content.type === "events" && content.events.some(({ data }) => data.includes(`"${id}"`));
