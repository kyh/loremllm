import { EveTurnError } from "@loremllm/eve";
import { ORPCError } from "@orpc/server";

const TURN_ERROR_CODES = new Map<unknown, string>([
  ["FORBIDDEN", "FORBIDDEN"],
  ["NOT_FOUND", "NO_SCENARIO_MATCHED"],
  ["TOO_MANY_REQUESTS", "LOREMLLM_RATE_LIMIT"],
]);

/**
 * A `findBestMatch` failure with the code eve clients branch on: the documented
 * error types in eve's casing. Any other error passes through unchanged.
 */
export const toEveTurnError = (error: Error) => {
  const code = error instanceof ORPCError ? TURN_ERROR_CODES.get(error.code) : undefined;

  return code === undefined ? error : new EveTurnError(code, error.message, { cause: error });
};
