import type { Exchange } from "@loremllm/record";

import { defineMock } from "../builders.ts";
import { isString } from "../guards.ts";
import { isJsonObject, parseJson } from "../json.ts";
import { completeRequest, textContent } from "../request.ts";
import type { ParsedRequest } from "../request.ts";
import type {
  Choice,
  MockMessage,
  MockRequest,
  MockTextContent,
  MockToolCallContent,
  ReplyPart,
  Scenario,
  StreamSettings,
  When,
} from "../types.ts";
import { parseMessages } from "../wire/anthropic.ts";
import { parseChat } from "../wire/openai-chat.ts";
import type { PreviousResponse } from "../wire/openai-responses.ts";
import { parseResponses } from "../wire/openai-responses.ts";
import { readReply } from "./replies.ts";
import type { RecordedEndpoint } from "./replies.ts";

const ENDPOINTS: RecordedEndpoint[] = ["/v1/chat/completions", "/v1/messages", "/v1/responses"];

type Previous = Map<string, PreviousResponse>;

const parseRequest = async (
  endpoint: RecordedEndpoint,
  { request }: Exchange,
  previous: Previous,
) => {
  let parsed: ParsedRequest;

  if (endpoint === "/v1/chat/completions") {
    ({ parsed } = parseChat(request.body));
  } else if (endpoint === "/v1/messages") {
    ({ parsed } = parseMessages(request.body));
  } else {
    ({ parsed } = await parseResponses(
      request.body,
      async (id) => await Promise.resolve(previous.get(id) ?? { conversationId: id, messages: [] }),
    ));
  }

  return completeRequest(parsed, {});
};

const responseIdOf = ({ response: { content } }: Exchange) => {
  if (content.type === "json") {
    return isJsonObject(content.value) && isString(content.value.id) ? content.value.id : undefined;
  }

  const text = content.type === "events" ? content.events.map(({ data }) => data).join("") : "";

  return /"id":\s*"(?<id>resp_[^"]+)"/u.exec(text)?.groups?.id;
};

const toHistory = (request: MockRequest, reply: ReplyPart[]) => {
  const answer: MockMessage = {
    content: reply.flatMap<MockTextContent | MockToolCallContent>((part) => {
      if (part.type === "tool-call") {
        const { input, toolCallId = "", toolName } = part;

        return [{ input, toolCallId, toolName, type: "tool-call" }];
      }

      return part.type === "text" ? [textContent(part.text)] : [];
    }),
    role: "assistant",
  };

  return [...request.messages.filter((message) => message.role !== "system"), answer];
};

const toScenarioReply = (request: MockRequest, reply: ReplyPart[]) =>
  reply.map((part) => {
    if (part.type === "tool-call") {
      const { input, toolName } = part;
      const call: ReplyPart = { input, toolName, type: "tool-call" };

      return call;
    }

    const value =
      part.type === "text" && request.schema !== undefined ? parseJson(part.text) : undefined;

    const kept: ReplyPart = value === undefined ? part : { type: "json", value };

    return kept;
  });

const conditionsOf = (request: MockRequest) => {
  const when: When = { turn: request.turn };
  const result = request.toolResults.at(-1);

  if (request.lastUserMessage !== "") {
    when.prompt = request.lastUserMessage;
  }

  if (request.schema !== undefined) {
    when.schema = true;
  }

  if (result !== undefined) {
    when.toolResult = { name: result.toolName, output: result.output.value };
  }

  return when;
};

const timingOf = ({ response: { atMs, content } }: Exchange) => {
  if (content.type !== "events") {
    return { initialDelayMs: atMs } satisfies StreamSettings;
  }

  const times = content.events.map((event) => event.atMs);
  const gaps = times.slice(1).map((time, index) => time - (times[index] ?? time));
  const middle = Math.floor(gaps.length / 2);
  const chunkDelayMs = gaps.toSorted((left, right) => left - right)[middle] ?? 0;
  const initialDelayMs = Math.max(0, (times.at(-1) ?? atMs) - chunkDelayMs * gaps.length);

  return { chunkDelayMs, initialDelayMs } satisfies StreamSettings;
};

interface Answered {
  request: MockRequest;
  reply: ReplyPart[];
  stream: StreamSettings;
}

const readExchange = async (exchange: Exchange, previous: Previous) => {
  const [path] = exchange.request.path.split("?");
  const endpoint = ENDPOINTS.find((candidate) => candidate === path);

  if (endpoint === undefined) {
    return [];
  }

  const request = await parseRequest(endpoint, exchange, previous);
  const recorded = readReply(endpoint, exchange.response);
  const reply = toScenarioReply(request, recorded);
  const id = responseIdOf(exchange);

  if (id !== undefined) {
    previous.set(id, {
      conversationId: request.conversationId,
      messages: toHistory(request, recorded),
    });
  }

  const answered: Answered[] = [{ reply, request, stream: timingOf(exchange) }];

  return answered;
};

const readInOrder: (exchanges: Exchange[], previous: Previous) => Promise<Answered[]> = async (
  [exchange, ...rest],
  previous,
) => {
  if (exchange === undefined) {
    return [];
  }

  const answered = await readExchange(exchange, previous);

  return [...answered, ...(await readInOrder(rest, previous))];
};

const withoutUsage = (reply: ReplyPart[]) =>
  JSON.stringify(reply.filter((part) => part.type !== "usage"));

const choicesOf = (answers: Answered[]) =>
  [...Map.groupBy(answers, ({ reply }) => withoutUsage(reply)).values()].flatMap(
    ([first, ...same]) => {
      const choice: Choice[] =
        first === undefined ? [] : [{ reply: first.reply, weight: same.length + 1 }];

      return choice;
    },
  );

const nameOf = (when: When) => {
  const said = isString(when.prompt) ? when.prompt.replaceAll(/\s+/gu, " ").slice(0, 40) : "Empty";
  const { toolResult } = when;
  const tool = isString(toolResult) ? toolResult : toolResult?.name;

  return tool === undefined ? said : `${said} after ${tool}`;
};

const specificity = ({ when }: Scenario) =>
  (isString(when?.prompt) ? when.prompt.length : 0) + (when?.schema === undefined ? 0 : 0.5);

const nameApart = (scenarios: Scenario[]) => {
  const seen = new Map<string, number>();

  return scenarios.map((scenario) => {
    const name = scenario.name ?? "";
    const times = (seen.get(name) ?? 0) + 1;
    seen.set(name, times);

    return times === 1 ? scenario : { ...scenario, name: `${name} (${String(times)})` };
  });
};

/**
 * Turns recordings into a mock: a scenario for each prompt and tool result, at the turn it came. A
 * request that was answered in several ways becomes a `oneOf`, weighted by how often each came back.
 */
export const mockFromRecordings = async (slug: string, recordings: Exchange[][]) => {
  const previous: Previous = new Map();

  const conversations = await Promise.all(
    recordings.map(async (exchanges) => await readInOrder(exchanges, previous)),
  );

  const alike = Map.groupBy(conversations.flat(), ({ request }) =>
    JSON.stringify(conditionsOf(request)),
  );

  const scenarios = [...alike.values()].flatMap((answers) => {
    const [first] = answers;

    if (first === undefined) {
      return [];
    }

    const when = conditionsOf(first.request);
    const choices = choicesOf(answers);

    const scenario: Scenario = {
      name: nameOf(when),
      reply: choices.length === 1 ? first.reply : { choices, type: "one-of" },
      stream: first.stream,
      when,
    };

    return [scenario];
  });

  return defineMock(slug, {
    scenarios: nameApart(
      scenarios.toSorted((left, right) => specificity(right) - specificity(left)),
    ),
  });
};
