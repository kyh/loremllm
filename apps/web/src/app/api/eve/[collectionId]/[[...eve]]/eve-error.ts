import { EveTurnError } from "@loremllm/eve";

import { matchFailureType } from "#/lib/best-match.ts";

/**
 * A `findBestMatch` failure with the code eve clients branch on: its documented
 * error type in eve's casing. Any other error passes through unchanged.
 */
export const toEveTurnError = (error: Error) => {
  const type = matchFailureType(error);

  return type === undefined
    ? error
    : new EveTurnError(type.toUpperCase().replaceAll("-", "_"), error.message, { cause: error });
};
