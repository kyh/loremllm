import type { Reply, ReplyFunction } from "loremllm";

export const isString = (value: unknown): value is string => typeof value === "string";

export const isReplyFunction = (reply: Reply): reply is ReplyFunction =>
  typeof reply === "function";
