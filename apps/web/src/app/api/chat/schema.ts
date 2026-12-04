import { z } from "zod";

const jsonValue = z.json();

export type JsonBody = z.infer<typeof jsonValue>;

const LoremParamsSchema = z.object({
  count: z.number().min(1).optional().default(1),
  paragraphLowerBound: z.number().min(1).optional().default(3),
  paragraphUpperBound: z.number().min(1).optional().default(7),
  sentenceLowerBound: z.number().min(1).optional().default(5),
  sentenceUpperBound: z.number().min(1).optional().default(15),
  suffix: z.string().optional().default("\n"),
  units: z.enum(["words", "sentences", "paragraphs"]).optional().default("sentences"),
  words: z.array(z.string()).optional(),
});

export const MarkdownRequestSchema = z.object({
  markdown: z.string().trim().min(1),
});

export const ChatRequestSchema = z.object({
  collectionId: z.string().min(1),
  messages: z.array(jsonValue).optional(),
});

export const LoremRequestSchema = LoremParamsSchema.extend({
  messages: z.array(jsonValue).optional(),
});

export class PayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayloadError";
  }
}

const parseAs = <T>(schema: z.ZodType<T>, body: JsonBody, label: string) => {
  const result = schema.safeParse(body);

  if (!result.success) {
    throw new PayloadError(
      `Invalid "${label}" request: ${result.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ")}`,
    );
  }

  return result.data;
};

const inboundTextPart = z
  .object({ text: z.string(), type: z.literal("text") })
  .nullable()
  .catch(null);

const inboundMessage = z
  .object({
    parts: z.array(inboundTextPart).catch([]),
    role: z.string().catch(""),
  })
  .catch({ parts: [], role: "" });

const extractUserQuery = (messages: readonly JsonBody[]) => {
  const inboundMessages = messages.map((message) => inboundMessage.parse(message));
  const lastUserMessage = inboundMessages.toReversed().find((message) => message.role === "user");

  return (lastUserMessage?.parts ?? [])
    .flatMap((part) => (part === null ? [] : [part.text]))
    .join("")
    .trim();
};

const requestTypes = {
  chat: (body: JsonBody) => {
    const { collectionId, messages } = parseAs(ChatRequestSchema, body, "chat");

    return { collectionId, query: extractUserQuery(messages ?? []), type: "chat" } as const;
  },
  lorem: (body: JsonBody) => {
    const { messages: _messages, ...params } = parseAs(LoremRequestSchema, body, "lorem");

    return { params, type: "lorem" } as const;
  },
  markdown: (body: JsonBody) => {
    const { markdown } = parseAs(MarkdownRequestSchema, body, "markdown");

    return { markdown, type: "markdown" } as const;
  },
};

const isRequestType = (type: string): type is keyof typeof requestTypes =>
  Object.hasOwn(requestTypes, type);

const explicitlyTypedBody = z.object({ type: z.string() });

const inferredOrder = [
  ["markdown", MarkdownRequestSchema],
  ["chat", ChatRequestSchema],
  ["lorem", LoremRequestSchema],
] as const;

/**
 * Reads a `/api/chat` body into the request it asks for: an explicit `type`
 * picks the schema, otherwise the first schema the body satisfies (markdown,
 * chat, then lorem). Throws `PayloadError` (a 400) when nothing fits.
 */
export const parseRequestPayload = (body: JsonBody) => {
  const explicitBody = explicitlyTypedBody.safeParse(body);

  if (explicitBody.success) {
    const { type } = explicitBody.data;

    if (!isRequestType(type)) {
      throw new PayloadError(
        `Unknown request type "${type}". Expected "chat", "markdown", or "lorem".`,
      );
    }

    return requestTypes[type](body);
  }

  const inferred = inferredOrder.find(([, schema]) => schema.safeParse(body).success);

  if (!inferred) {
    throw new PayloadError("Invalid request payload");
  }

  return requestTypes[inferred[0]](body);
};
