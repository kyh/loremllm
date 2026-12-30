import { isString } from "./guards.ts";
import { isJsonObject, parseJson } from "./json.ts";
import { MockProblemError } from "./problem.ts";
import { hashText } from "./random.ts";
import type {
  JsonValue,
  MockMessage,
  MockRequest,
  MockTextContent,
  MockToolCallContent,
  MockToolResultContent,
} from "./types.ts";
import type { ZodType } from "zod";

/** What a wire format reads out of a request body. */
export type ParsedRequest = Omit<
  MockRequest,
  "conversationId" | "headers" | "lastUserMessage" | "system" | "toolResults" | "turn"
> & {
  /** The conversation the format itself names, if it does. */
  conversationId?: string | undefined;
};

export const textContent = (value: string) =>
  ({ text: value, type: "text" }) satisfies MockTextContent;

/** The text of a message's content, which every format writes as a string or as typed parts. */
export const textOf = (content: JsonValue | undefined) => {
  if (isString(content)) {
    return content;
  }

  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .map((part) => (isJsonObject(part) && isString(part.text) ? part.text : ""))
    .filter((value) => value !== "")
    .join("\n");
};

export const parseBody = <BODY>(schema: ZodType<BODY>, body: JsonValue) => {
  const parsed = schema.safeParse(body);

  if (parsed.success) {
    return parsed.data;
  }

  const [issue] = parsed.error.issues;
  const path = issue?.path.join(".") ?? "";

  throw new MockProblemError(
    "invalid-request",
    path === "" ? (issue?.message ?? "Invalid request body.") : `${path}: ${issue?.message ?? ""}`,
  );
};

export const parseArguments = (value: string) => parseJson(value) ?? value;

/** A tool result as its message carries it: JSON when it reads as JSON, text otherwise. */
export const toolResult = (
  toolCallId: string,
  toolName: string,
  value: JsonValue,
  isError = false,
) => {
  const parsed = isString(value) ? parseJson(value) : value;

  const output: MockToolResultContent["output"] =
    parsed === undefined
      ? { type: isError ? "error-text" : "text", value: isString(value) ? value : "" }
      : { type: isError ? "error-json" : "json", value: parsed };

  return { output, toolCallId, toolName, type: "tool-result" } satisfies MockToolResultContent;
};

/** The name of the tool a call id belongs to, from the calls made so far. */
export const toolNameOf = (messages: MockMessage[], toolCallId: string) => {
  for (const message of messages.toReversed()) {
    if (message.role === "assistant") {
      const call = message.content.find(
        (part): part is MockToolCallContent =>
          part.type === "tool-call" && part.toolCallId === toolCallId,
      );

      if (call !== undefined) {
        return call.toolName;
      }
    }
  }

  return toolCallId;
};

const userText = (message: MockMessage | undefined) =>
  message?.role === "user" ? message.content.map((part) => part.text).join("\n") : "";

const trailingToolResults = (messages: MockMessage[]) => {
  const last = messages.findLastIndex((message) => message.role !== "tool");

  return messages
    .slice(last + 1)
    .flatMap((message) => (message.role === "tool" ? message.content : []));
};

export const completeRequest = (parsed: ParsedRequest, headers: Record<string, string>) => {
  const { messages } = parsed;
  const users = messages.filter((message) => message.role === "user");

  const system = messages
    .map((message) => (message.role === "system" ? message.content : ""))
    .filter((value) => value !== "")
    .join("\n");

  const request: MockRequest = {
    ...parsed,
    conversationId:
      headers["loremllm-conversation-id"] ??
      parsed.conversationId ??
      `conv_${hashText(JSON.stringify([system, userText(users[0])]))}`,
    headers,
    lastUserMessage: userText(users.at(-1)),
    system,
    toolResults: trailingToolResults(messages),
    turn: users.length,
  };

  return request;
};

/** What the seed is made from: everything the caller said, without the ids clients make up. */
export const requestContent = (request: MockRequest) =>
  JSON.stringify([
    request.model,
    request.tools,
    request.messages.map((message) =>
      isString(message.content)
        ? [message.role, message.content]
        : [
            message.role,
            ...message.content.map((part) => {
              switch (part.type) {
                case "text": {
                  return part.text;
                }

                case "tool-call": {
                  return [part.toolName, part.input];
                }

                case "tool-result": {
                  return [part.toolName, part.output.value];
                }

                default: {
                  return null;
                }
              }
            }),
          ],
    ),
  ]);
