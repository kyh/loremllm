import { z } from "zod";

const failureSchema = z.object({
  error: z.object({ code: z.string().optional(), message: z.string().optional() }).catch({}),
  status: z.number(),
});

const FALLBACK_MESSAGE = "Something went wrong. Try again.";

const messageOf = (thrown: Error) => {
  const parsed = failureSchema.safeParse(thrown);

  if (parsed.success) {
    return parsed.data.error.message;
  }

  return thrown.message;
};

/**
 * The server's code and message behind a thrown better-auth client call, whose own `message` is
 * only the status code ("UNAUTHORIZED"), or a plain error's message.
 */
export const authFailureOf = (thrown: Error) => {
  const parsed = failureSchema.safeParse(thrown);
  const message = messageOf(thrown);

  return {
    code: parsed.success ? parsed.data.error.code : undefined,
    message: message === undefined || message === "" ? FALLBACK_MESSAGE : message,
  };
};
