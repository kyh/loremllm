import type { ReplyFunction, Reply } from "./types.ts";

export const isString = (value: unknown): value is string => typeof value === "string";

export const isNumber = (value: unknown): value is number => typeof value === "number";

export const isReplyFunction = (reply: Reply): reply is ReplyFunction =>
  typeof reply === "function";
