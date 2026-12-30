import { REST_PREFIX, REST_ROUTES } from "#/app/api/v1/[...path]/rest-routes.ts";
import { siteConfig } from "#/lib/site-config.ts";

import { siteSummary } from "./site-overview.ts";

const problemSchema = {
  properties: {
    detail: { description: "Human-readable explanation of this failure.", type: "string" },
    status: { description: "The HTTP status code.", type: "integer" },
    title: { description: "Short summary of the status.", type: "string" },
    type: {
      description: `What went wrong, as a link to its entry in ${siteConfig.url}/docs/reference/errors, or \`about:blank\` when the status says it all.`,
      type: "string",
    },
  },
  required: ["type", "title", "status", "detail"],
  type: "object",
};

const messagesSchema = {
  description:
    "AI SDK `UIMessage[]`, as sent by `useChat`. For `chat`, the text parts of the last user message are the query.",
  items: { type: "object" },
  type: "array",
};

const loremRequest = {
  properties: {
    count: { default: 1, description: "How many units to generate.", minimum: 1, type: "number" },
    messages: messagesSchema,
    paragraphLowerBound: { default: 3, minimum: 1, type: "number" },
    paragraphUpperBound: { default: 7, minimum: 1, type: "number" },
    sentenceLowerBound: { default: 5, minimum: 1, type: "number" },
    sentenceUpperBound: { default: 15, minimum: 1, type: "number" },
    suffix: { default: "\n", description: "Separator between paragraphs.", type: "string" },
    type: { const: "lorem", type: "string" },
    units: {
      default: "sentences",
      enum: ["words", "sentences", "paragraphs"],
      type: "string",
    },
    words: {
      description: "Custom vocabulary to draw from instead of Latin filler.",
      items: { type: "string" },
      type: "array",
    },
  },
  required: ["type"],
  title: "LoremRequest",
  type: "object",
};

const markdownRequest = {
  properties: {
    markdown: {
      description: "Markdown streamed back verbatim, in word-sized chunks.",
      minLength: 1,
      type: "string",
    },
    type: { const: "markdown", type: "string" },
  },
  required: ["type", "markdown"],
  title: "MarkdownRequest",
  type: "object",
};

const chatRequest = {
  properties: {
    collectionId: {
      description: "The public id of a collection. Private collections answer 403.",
      minLength: 1,
      type: "string",
    },
    messages: messagesSchema,
    type: { const: "chat", type: "string" },
  },
  required: ["type", "collectionId"],
  title: "ChatRequest",
  type: "object",
};

const problemResponse = (description: string) => ({
  content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } },
  description,
});

type RestRoute = (typeof REST_ROUTES)[number];

const REQUEST_FILTERS = [
  ["scenario", "Answered by this scenario."],
  ["status", "Answered with this status."],
  ["conversation", "Part of this conversation."],
  ["prompt", "The prompt contains this text."],
  ["since", "Received at or after this ISO time."],
  ["unmatched", "`true` for those no scenario answered."],
  ["limit", "How many, up to 100. 50 by default."],
  ["before", "The `next` of the page before this one."],
] as const;

const filterParameters = REQUEST_FILTERS.map(([name, description]) => ({
  description,
  in: "query",
  name,
  required: false,
  schema: { type: "string" },
}));

const restOperation = (route: RestRoute) => ({
  parameters: [
    ...[...route.path.matchAll(/:(?<name>\w+)/gu)].map(({ groups }) => ({
      in: "path",
      name: groups?.name ?? "",
      required: true,
      schema: { type: "string" },
    })),
    ...(route.path.endsWith("/requests") ? filterParameters : []),
  ],
  requestBody:
    route.body === undefined
      ? undefined
      : {
          content: { "application/json": { schema: { type: "object" } } },
          description: `${route.body}. See ${siteConfig.url}/docs/reference/rest-api.`,
          required: true,
        },
  responses: {
    [String(route.status ?? 200)]: {
      content: { "application/json": { schema: {} } },
      description: "Done.",
    },
    "400": problemResponse("The request isn't valid. `detail` says where."),
    "401": problemResponse("There's no working project key."),
    "403": problemResponse("The key lacks the scope this needs."),
    "404": problemResponse("The project has nothing by this name."),
    "409": problemResponse("It would clash with what's there, or go over a limit."),
    "429": problemResponse("The project is over its requests a minute."),
  },
  security: route.isPublic === true ? [] : [{ projectKey: [] }],
  summary: route.summary,
  tags: ["project"],
});

const restPaths = () => {
  const paths: Record<string, Record<string, ReturnType<typeof restOperation>>> = {};

  for (const route of REST_ROUTES) {
    const path = `${REST_PREFIX}${route.path.replaceAll(/:(?<name>\w+)/gu, "{$<name>}")}`;
    paths[path] = { ...paths[path], [route.method.toLowerCase()]: restOperation(route) };
  }

  return paths;
};

export const buildOpenApiDocument = () => ({
  components: {
    securitySchemes: {
      projectKey: {
        description: "A project key, made in the dashboard under Settings.",
        scheme: "bearer",
        type: "http",
      },
    },
    schemas: {
      ChatRequest: chatRequest,
      LoremRequest: loremRequest,
      MarkdownRequest: markdownRequest,
      Problem: problemSchema,
    },
  },
  externalDocs: { description: "API reference", url: `${siteConfig.url}/docs` },
  info: {
    contact: {
      email: siteConfig.email,
      name: siteConfig.author.name,
      url: `${siteConfig.url}/contact`,
    },
    description: siteSummary,
    termsOfService: `${siteConfig.url}/terms`,
    title: `${siteConfig.name} API`,
    version: "1.0.0",
  },
  openapi: "3.1.0",
  paths: {
    ...restPaths(),
    "/api/chat": {
      post: {
        description:
          "Streams a mock assistant reply as an AI SDK UI message stream (server-sent events), readable by `useChat` without an adapter. `lorem` and `markdown` need no account; `chat` queries a public collection by embedding similarity and reports the matched interaction's `interactionId`, `title` and `similarity` as message metadata on the finish event. Unknown properties are ignored. Bodies without `type` are still accepted and routed by shape, for backwards compatibility, but new callers should always set it.",
        operationId: "streamMockResponse",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                discriminator: { propertyName: "type" },
                oneOf: [
                  { $ref: "#/components/schemas/LoremRequest" },
                  { $ref: "#/components/schemas/MarkdownRequest" },
                  { $ref: "#/components/schemas/ChatRequest" },
                ],
              },
            },
          },
          required: true,
        },
        responses: {
          "200": {
            content: {
              "text/event-stream": {
                schema: {
                  description: "AI SDK UI message stream: one JSON chunk per `data:` line.",
                  type: "string",
                },
              },
            },
            description: "The streamed mock response.",
          },
          "400": problemResponse("The body is not valid JSON or does not match any request type."),
          "403": problemResponse("The collection exists but is not public."),
          "404": problemResponse(
            "Unknown collection, an empty collection, or no interaction above its similarity threshold.",
          ),
          "429": {
            ...problemResponse(
              "The project the collection belongs to is over its requests a minute.",
            ),
            headers: {
              "Retry-After": {
                description: "Seconds until the limit lifts.",
                schema: { type: "integer" },
              },
              "loremllm-limit": {
                description: "The platform limit that was hit, such as `requests-per-minute`.",
                schema: { type: "string" },
              },
            },
          },
          "500": problemResponse("Unexpected failure, e.g. the embedding provider is unavailable."),
        },
        security: [],
        summary: "Stream a mock LLM response",
        tags: ["chat"],
      },
    },
  },
  servers: [{ url: siteConfig.url }],
  tags: [
    { description: "Mock chat completions", name: "chat" },
    { description: "Mocks, requests and keys of a project", name: "project" },
  ],
});
