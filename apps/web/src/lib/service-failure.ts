import { ORPCError } from "@orpc/server";
import { z } from "zod";

import type { ProblemType } from "./problem.ts";

const TYPES = new Map<string, ProblemType>([
  ["BAD_REQUEST", "invalid-request"],
  ["CONFLICT", "conflict"],
  ["FORBIDDEN", "forbidden"],
  ["NOT_FOUND", "not-found"],
  ["PAYLOAD_TOO_LARGE", "request-too-large"],
  ["TOO_MANY_REQUESTS", "loremllm-rate-limit"],
  ["UNAUTHORIZED", "unauthorized"],
]);

const mockMissing = z.object({ missing: z.literal("mock") });

const invalidInput = z.object({
  issues: z
    .array(z.object({ message: z.string(), path: z.array(z.union([z.string(), z.number()])) }))
    .min(1),
});

const refusal = z.object({ code: z.string(), data: z.unknown(), message: z.string() });

const describe = ({ data, message }: z.infer<typeof refusal>) => {
  const [issue] = invalidInput.safeParse(data).data?.issues ?? [];

  if (issue === undefined) {
    return message;
  }

  return issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`;
};

/**
 * A failure of the service as a documented problem. One the service didn't mean, such as a database
 * error, says nothing of itself: its message can hold a query.
 */
export const serviceFailure = (error: Error | undefined) => {
  const refused = error instanceof ORPCError ? refusal.safeParse(error).data : undefined;
  const type = refused === undefined ? undefined : TYPES.get(refused.code);

  if (refused === undefined || type === undefined) {
    return {
      detail: "Something broke on our side. Try again in a minute.",
      type: "internal",
    } as const;
  }

  return {
    detail: describe(refused),
    type: mockMissing.safeParse(refused.data).success ? ("mock-not-found" as const) : type,
  };
};
