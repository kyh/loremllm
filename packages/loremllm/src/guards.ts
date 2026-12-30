import { z } from "zod";

import type { OneOfReply, Reply, ReplyFunction, SequenceReply } from "./types.ts";

export const isString = (value: unknown): value is string => typeof value === "string";

export const isNumber = (value: unknown): value is number => typeof value === "number";

export const isReplyFunction = <PART, CONTEXT>(
  reply: Reply<PART, CONTEXT>,
): reply is ReplyFunction<PART, CONTEXT> => typeof reply === "function";

export const isReplyList = <PART, CONTEXT>(
  reply: Reply<PART, CONTEXT>,
): reply is Reply<PART, CONTEXT>[] => Array.isArray(reply);

const sequenceReply = z.object({ type: z.literal("sequence") });

const oneOfReply = z.object({ type: z.literal("one-of") });

export const isSequence = <PART, CONTEXT>(
  reply: Reply<PART, CONTEXT>,
): reply is SequenceReply<PART, CONTEXT> => sequenceReply.safeParse(reply).success;

export const isOneOf = <PART, CONTEXT>(
  reply: Reply<PART, CONTEXT>,
): reply is OneOfReply<PART, CONTEXT> => oneOfReply.safeParse(reply).success;
