import { z } from "zod";

/**
 * RFC 9457 problem details — the error body of every public API route, so an
 * agent can branch on `status` and read `detail` without scraping text.
 */

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

export const PROBLEM_TYPES = {
  conflict: { status: 409, title: "Conflict" },
  forbidden: { status: 403, title: "Forbidden" },
  internal: { status: 500, title: "Internal error" },
  "invalid-request": { status: 400, title: "Invalid request" },
  "loremllm-rate-limit": { status: 429, title: "LoremLLM rate limit" },
  "mock-not-found": { status: 404, title: "Mock not found" },
  "no-scenario-matched": { status: 404, title: "No scenario matched" },
  "not-found": { status: 404, title: "Not found" },
  "request-too-large": { status: 413, title: "Request too large" },
  unauthorized: { status: 401, title: "Unauthorized" },
} as const;

export type ProblemType = keyof typeof PROBLEM_TYPES;

// WARNING: clients compare `type`, so it names production everywhere, never this deployment's own URL.
const PROBLEM_TYPE_BASE = "https://www.loremllm.com/docs/reference/errors";

const statusTitles = new Map([
  [400, "Bad Request"],
  [403, "Forbidden"],
  [404, "Not Found"],
  [405, "Method Not Allowed"],
  [500, "Internal Server Error"],
]);

interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  /** Repeats the detail where OpenAI's and Anthropic's SDKs look for a message. */
  error?: { message: string; type: string };
}

const respondWith = (problem: Problem, headers?: HeadersInit) => {
  const merged = new Headers(headers);
  merged.set("Content-Type", PROBLEM_CONTENT_TYPE);

  return Response.json(problem, { headers: merged, status: problem.status });
};

/** A problem no documented type covers, such as a wrong method or an unknown route. */
export const problemResponse = (status: number, detail: string, headers?: HeadersInit) =>
  respondWith(
    { detail, status, title: statusTitles.get(status) ?? "Error", type: "about:blank" },
    headers,
  );

/** A problem of a documented type, which sets its status and title. */
export const typedProblemResponse = (type: ProblemType, detail: string, headers?: HeadersInit) =>
  respondWith({ ...PROBLEM_TYPES[type], detail, type: `${PROBLEM_TYPE_BASE}#${type}` }, headers);

/** The same, for a caller that may be a provider's SDK. */
export const providerProblemResponse = (type: ProblemType, detail: string, headers?: HeadersInit) =>
  respondWith(
    {
      ...PROBLEM_TYPES[type],
      detail,
      error: { message: detail, type },
      type: `${PROBLEM_TYPE_BASE}#${type}`,
    },
    headers,
  );

const problemDetail = z.object({ detail: z.string() });

/**
 * `useChat` surfaces a failed response's raw body as `error.message`; this
 * recovers the human sentence from a problem document and passes any other
 * text through unchanged.
 */
export const readProblemDetail = (message: string) => {
  try {
    const parsed = problemDetail.safeParse(JSON.parse(message));

    return parsed.success ? parsed.data.detail : message;
  } catch {
    return message;
  }
};
