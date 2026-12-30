import { isOneOf, isReplyFunction, isReplyList, isSequence } from "./guards.ts";
import { sampleSchema, schemaMismatch } from "./json-schema.ts";
import { isJsonObject, jsonValue } from "./json.ts";
import { generateLorem } from "./lorem.ts";
import { MockProblemError } from "./problem.ts";
import type { Random } from "./random.ts";
import { createRandom, hashText } from "./random.ts";
import type { ConversationStore } from "./store.ts";
import { createTemplater, matchFields } from "./template.ts";
import type {
  DelayPart,
  ErrorPart,
  FaultPart,
  FinishPart,
  Guard,
  JsonObject,
  JsonPart,
  JsonValue,
  MockRequest,
  OneOfReply,
  Reply,
  ReplyContext,
  ReplyPart,
  SequenceReply,
  SourcePart,
  ToolCallPart,
  UsagePart,
} from "./types.ts";

/** A reply part with nothing left to work out: generated text generated, templates filled in. */
export type ResolvedPart =
  | DelayPart
  | ErrorPart
  | FaultPart
  | FinishPart
  | SourcePart
  | UsagePart
  | { type: "json"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "text"; text: string; chunking?: "line" }
  | (Omit<ToolCallPart, "toolCallId"> & { toolCallId: string });

export interface ResolveInput {
  reply: Reply;
  context: ReplyContext;
  request: MockRequest;
  /** The scenario's label, which keeps its sequences apart from other scenarios'. */
  scenario: string;
  /** The name of the result to pick wherever a choice has it. */
  pin: string | undefined;
  store: ConversationStore;
  guard: Guard;
  /** The most text placeholders can add. */
  maxPlaceholderChars: number;
}

const drawChoice = <PART, CONTEXT>(
  reply: OneOfReply<PART, CONTEXT>,
  roll: number,
  pin: string | undefined,
) => {
  const choices = reply.choices.map((choice, index) => ({
    label: choice.name ?? String(index),
    reply: choice.reply,
    weight: Math.max(0, choice.weight ?? 1),
  }));

  const pinned = choices.find((choice) => choice.label === pin);

  if (pinned !== undefined) {
    return pinned;
  }

  let remaining = roll * choices.reduce((total, choice) => total + choice.weight, 0);

  for (const choice of choices) {
    remaining -= choice.weight;

    if (remaining < 0) {
      return choice;
    }
  }

  throw new MockProblemError("internal", "A oneOf needs a choice with a weight above 0.");
};

const pickInSequence = <PART, CONTEXT>(reply: SequenceReply<PART, CONTEXT>, count: number) => {
  const last = reply.replies.length - 1;
  const index = reply.loop === true ? count % reply.replies.length : Math.min(count, last);

  return reply.replies[index] ?? [];
};

/** The JSON a part stands for, held to the schema the caller expects. */
export const jsonText = (part: JsonPart, schema: JsonObject | undefined, seed: string) => {
  if ("value" in part) {
    const mismatch = schema === undefined ? undefined : schemaMismatch(part.value, schema);

    if (mismatch !== undefined) {
      throw new MockProblemError(
        "reply-schema-mismatch",
        `The json reply doesn't fit the schema this request asked for. ${mismatch}`,
      );
    }

    return JSON.stringify(part.value);
  }

  if (schema === undefined) {
    throw new MockProblemError(
      "reply-schema-mismatch",
      "The reply builds JSON from the request's schema, and this request has none.",
    );
  }

  const sampled = sampleSchema(schema, createRandom(seed));

  return JSON.stringify(
    isJsonObject(sampled) && part.values !== undefined ? { ...sampled, ...part.values } : sampled,
  );
};

interface WalkInput<PART, CONTEXT, RESOLVED> {
  reply: Reply<PART, CONTEXT>;
  context: CONTEXT;
  conversationId: string;
  /** Keeps the reply's sequences apart from other scenarios'. */
  scenario: string;
  pin: string | undefined;
  random: Random;
  store: ConversationStore;
  /** `isStatic` is false for a part a function returned, whose placeholders are left alone. */
  resolvePart: (part: PART, isStatic: boolean) => RESOLVED;
}

/** Makes every choice in a reply and flattens it, in order. */
export const walkReply = async <PART, CONTEXT, RESOLVED>(
  input: WalkInput<PART, CONTEXT, RESOLVED>,
) => {
  const results: string[] = [];
  let sequences = 0;

  const walkOne: (reply: Reply<PART, CONTEXT>, isStatic: boolean) => Promise<RESOLVED[]> = async (
    reply,
    isStatic,
  ) => {
    if (isReplyFunction(reply)) {
      return await walkOne(await reply(input.context), false);
    }

    if (isReplyList(reply)) {
      return await walkAll(reply, isStatic);
    }

    if (isSequence(reply)) {
      const key = `sequence:${input.scenario}:${sequences}`;
      sequences += 1;

      return await walkOne(
        pickInSequence(reply, await input.store.count(input.conversationId, key)),
        isStatic,
      );
    }

    if (isOneOf(reply)) {
      const choice = drawChoice(reply, input.random.next(), input.pin);
      results.push(choice.label);

      return await walkOne(choice.reply, isStatic);
    }

    return [input.resolvePart(reply, isStatic)];
  };

  const walkAll: (
    replies: Reply<PART, CONTEXT>[],
    isStatic: boolean,
  ) => Promise<RESOLVED[]> = async ([first, ...rest], isStatic) =>
    first === undefined
      ? []
      : [...(await walkOne(first, isStatic)), ...(await walkAll(rest, isStatic))];

  const parts = await walkOne(input.reply, true);

  return { parts, result: results[0] };
};

/** What a scenario's reply comes to for one request. */
export const resolveReply = async (input: ResolveInput) => {
  const { context, request } = input;
  const random = createRandom(context.seed);

  const templater = await createTemplater(
    input.reply,
    {
      headers: context.headers,
      lastUserMessage: context.lastUserMessage,
      match: matchFields(context.match),
      metadata: context.metadata,
      model: context.model,
      toolResults: context.toolResults,
      turn: context.turn,
    },
    context.seed,
    input.maxPlaceholderChars,
  );

  let toolCalls = 0;

  const nextToolCallId = () => {
    toolCalls += 1;

    return `call_${hashText(`${context.seed}:${request.messages.length}:${toolCalls}`)}`;
  };

  const resolvePart = (part: ReplyPart, isStatic: boolean) => {
    const fill = isStatic ? templater.fillText : (value: string) => value;
    const fillValue = isStatic ? templater.fillValue : (value: JsonValue) => jsonValue.parse(value);

    switch (part.type) {
      case "json": {
        const filled: JsonPart =
          "value" in part ? { type: "json", value: fillValue(part.value) } : part;

        return {
          text: jsonText(filled, request.schema?.schema, context.seed),
          type: "json",
        } as const;
      }

      case "lorem": {
        return { text: generateLorem(part, random), type: "text" } as const;
      }

      case "markdown": {
        return { chunking: "line", text: fill(part.text), type: "text" } as const;
      }

      case "reasoning":
      case "text": {
        return { text: fill(part.text), type: part.type } as const;
      }

      case "tool-call": {
        const call: Extract<ResolvedPart, { type: "tool-call" }> = {
          input: fillValue(part.input),
          toolCallId: part.toolCallId ?? nextToolCallId(),
          toolName: part.toolName,
          type: "tool-call",
        };

        if (part.output !== undefined) {
          call.output = fillValue(part.output);
        }

        if (part.error !== undefined) {
          call.error = fill(part.error);
        }

        return call;
      }

      case "delay":
      case "error":
      case "fault":
      case "finish":
      case "source":
      case "usage": {
        return part;
      }

      default: {
        throw new MockProblemError("internal", `A reply can't hold ${JSON.stringify(part)}.`);
      }
    }
  };

  return await walkReply<ReplyPart, ReplyContext, ResolvedPart>({
    context,
    conversationId: request.conversationId,
    pin: input.pin,
    random,
    reply: input.reply,
    resolvePart: (part, isStatic) => input.guard(() => resolvePart(part, isStatic)),
    scenario: input.scenario,
    store: input.store,
  });
};
