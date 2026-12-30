import type { JsonValue } from "loremllm";

import { isString } from "./guards.ts";

/** A matcher that decides for itself, such as `expect.any(String)`. */
export interface AsymmetricMatcher {
  asymmetricMatch: (actual: JsonValue | undefined) => boolean;
}

/** Part of a value: objects may leave fields out, and any place can hold an asymmetric matcher. */
export type Expected =
  | string
  | number
  | boolean
  | null
  | AsymmetricMatcher
  | Expected[]
  | { [key: string]: Expected | undefined };

type ExpectedObject = Exclude<Expected, string | number | boolean | null | Expected[]>;

const isObject = (value: Expected | undefined): value is ExpectedObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAsymmetric = (value: Expected | undefined): value is AsymmetricMatcher =>
  isObject(value) && typeof value.asymmetricMatch === "function";

const isJsonObject = (value: JsonValue | undefined): value is { [key: string]: JsonValue } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `actual` has everything `expected` does. Objects may have more, arrays may not. */
export const matches: (actual: JsonValue | undefined, expected: Expected | undefined) => boolean = (
  actual,
  expected,
) => {
  if (isAsymmetric(expected)) {
    return expected.asymmetricMatch(actual);
  }

  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matches(actual[index], item))
    );
  }

  if (isObject(expected)) {
    return (
      isJsonObject(actual) &&
      Object.entries(expected).every(([key, value]) => matches(actual[key], value))
    );
  }

  return Object.is(actual, expected);
};

/** A string is contained in the text, ignoring case. A RegExp is tested. */
export const matchesText = (actual: string, expected: string | RegExp) =>
  isString(expected)
    ? actual.toLowerCase().includes(expected.toLowerCase())
    : new RegExp(expected.source, expected.flags.replaceAll(/[gy]/gu, "")).test(actual);
