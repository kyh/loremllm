import { ORPCError } from "@orpc/client";

const PERMANENT_ERROR_CODES: ReadonlySet<string> = new Set([
  "BAD_REQUEST",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
]);

const MAX_QUERY_RETRIES = 3;

const isORPCError = (error: Error): error is ORPCError<string, unknown> =>
  error instanceof ORPCError;

/**
 * TanStack Query's `retry` for every client of the contract: an answer the server would repeat
 * (bad input, no session, no such record) fails at once; a network or server fault keeps
 * TanStack's three retries.
 */
export const shouldRetryQuery = (failureCount: number, error: Error) =>
  failureCount < MAX_QUERY_RETRIES &&
  !(isORPCError(error) && PERMANENT_ERROR_CODES.has(error.code));
