import { z } from "zod";

const LIMIT_HEADER = "loremllm-limit";

const RETRY_AFTER_HEADER = "Retry-After";

/** What a cross-origin caller must be allowed to read, as `Access-Control-Expose-Headers`. */
export const EXPOSED_LIMIT_HEADERS = `${LIMIT_HEADER}, ${RETRY_AFTER_HEADER}`;

const rateLimited = z.object({
  code: z.literal("TOO_MANY_REQUESTS"),
  data: z.object({ retryAfterSeconds: z.number() }),
});

/**
 * The documented headers of a response a platform limit caused: which limit it
 * was, and the seconds until it lifts. Undefined for any other failure.
 */
export const platformLimitHeaders = (error: Error | undefined) => {
  const parsed = rateLimited.safeParse(error);

  return parsed.success
    ? {
        [LIMIT_HEADER]: "requests-per-minute",
        [RETRY_AFTER_HEADER]: String(parsed.data.data.retryAfterSeconds),
      }
    : undefined;
};

/** `response` with the limit headers of the failure behind it, readable from any origin. */
export const withPlatformLimitHeaders = (response: Response, failure: Error | undefined) => {
  const limitHeaders = platformLimitHeaders(failure);

  if (!limitHeaders) {
    return response;
  }

  const headers = new Headers(response.headers);

  for (const [name, value] of Object.entries(limitHeaders)) {
    headers.set(name, value);
  }

  headers.append("Access-Control-Expose-Headers", EXPOSED_LIMIT_HEADERS);

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};
