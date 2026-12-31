import { sql } from "drizzle-orm";
import { customType, index, primaryKey, snakeCase, uniqueIndex } from "drizzle-orm/sqlite-core";

import { organization, user } from "./drizzle-schema-auth.ts";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

interface JsonObject {
  [key: string]: JsonValue;
}

const float32Array = customType<{
  data: number[];
  config: { dimensions: number };
  configRequired: true;
  driverData: Buffer;
}>({
  dataType(config) {
    return `F32_BLOB(${config.dimensions})`;
  },
  fromDriver(value: Buffer) {
    return [...new Float32Array(value.buffer)];
  },
  toDriver(value: number[]) {
    return sql`vector32(${JSON.stringify(value)})`;
  },
});

/**
 * Mock Collection
 * A collection of mock interactions. Typically used to mock a specific feature.
 *
 * @example
 * name: "Website Chatbot"
 *
 * @example
 * name: "API Documentation Chatbot"
 */
export const mockCollection = snakeCase.table("mock_collection", (t) => ({
  createdAt: t
    .integer({ mode: "timestamp" })
    .$defaultFn(() => new Date())
    .notNull(),
  description: t.text(),
  id: t
    .text()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  isPublic: t.integer({ mode: "boolean" }).notNull().default(false),
  metadata: t.text({ mode: "json" }).$type<JsonObject>().default({}),
  minSimilarity: t.real().notNull().default(0),
  name: t.text(),
  organizationId: t
    .text()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  publicId: t.text().notNull().unique(),
  updatedAt: t
    .integer({ mode: "timestamp" })
    .$defaultFn(() => new Date())
    .notNull(),
}));

/**
 * Mock Interaction
 * An interaction in a mock collection.
 *
 * @example
 * title: "Generic Response"
 * input: "What is the weather in San Francisco?"
 * output: "The weather in San Francisco is sunny and 60 degrees."
 * responseSchema: "LanguageModelV2StreamPart"
 */
export const mockInteraction = snakeCase.table("mock_interaction", (t) => ({
  collectionId: t.text().references(() => mockCollection.id, { onDelete: "cascade" }),
  createdAt: t
    .integer({ mode: "timestamp" })
    .$defaultFn(() => new Date())
    .notNull(),
  description: t.text(),
  id: t
    .text()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  input: t.text().notNull(),
  metadata: t.text({ mode: "json" }).$type<JsonObject>().default({}).notNull(),
  output: t.text().notNull(),
  responseSchema: t.text().notNull().default("LanguageModelV2StreamPart"),
  title: t.text().notNull(),
  updatedAt: t
    .integer({ mode: "timestamp" })
    .$defaultFn(() => new Date())
    .notNull(),
  vector: float32Array("vector", { dimensions: 1536 }),
}));

/**
 * Mock Eve Session
 * Server-side session state for the hosted eve-protocol endpoints
 * (/api/eve/[collectionId]). Holds the serialized session record
 * (event log + conversation history) that the @loremllm/eve
 * handler needs across requests — create/continue POSTs and stream GETs
 * can land on different serverless instances.
 */
export const mockEveSession = snakeCase.table("mock_eve_session", (t) => ({
  collectionPublicId: t
    .text()
    .notNull()
    .references(() => mockCollection.publicId, { onDelete: "cascade" }),
  createdAt: t
    .integer({ mode: "timestamp" })
    .$defaultFn(() => new Date())
    .notNull(),
  id: t.text().primaryKey(),
  record: t.text({ mode: "json" }).notNull(),
  updatedAt: t
    .integer({ mode: "timestamp" })
    .$defaultFn(() => new Date())
    .notNull(),
}));

/**
 * Mock
 * A mock written as scenarios (the `loremllm` package's format), served at
 * /m/<organization slug>/<slug>. What it answers lives in its versions; only
 * what holds for all of them is here.
 */
export const mock = snakeCase.table(
  "mock",
  (t) => ({
    createdAt: t
      .integer({ mode: "timestamp" })
      .$defaultFn(() => new Date())
      .notNull(),
    id: t
      .text()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    latestVersion: t.integer().notNull().default(1),
    managedBy: t
      .text({ enum: ["config", "dashboard"] })
      .notNull()
      .default("dashboard"),
    organizationId: t
      .text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    slug: t.text().notNull(),
    updatedAt: t
      .integer({ mode: "timestamp" })
      .$defaultFn(() => new Date())
      .notNull(),
    visibility: t
      .text({ enum: ["private", "public"] })
      .notNull()
      .default("private"),
  }),
  (table) => [uniqueIndex("mock_organization_slug_idx").on(table.organizationId, table.slug)],
);

/** One published definition of a mock. Never edited: a change publishes the next one. */
export const mockVersion = snakeCase.table(
  "mock_version",
  (t) => ({
    createdAt: t
      .integer({ mode: "timestamp" })
      .$defaultFn(() => new Date())
      .notNull(),
    definition: t.text({ mode: "json" }).$type<JsonObject>().notNull(),
    mockId: t
      .text()
      .notNull()
      .references(() => mock.id, { onDelete: "cascade" }),
    version: t.integer().notNull(),
  }),
  (table) => [primaryKey({ columns: [table.mockId, table.version] })],
);

/** One request a hosted mock answered. `log` is the engine's RequestLog, trimmed to fit. */
export const mockRequest = snakeCase.table(
  "mock_request",
  (t) => ({
    at: t.integer({ mode: "timestamp_ms" }).notNull(),
    conversationId: t.text().notNull(),
    durationMs: t.integer().notNull(),
    endpoint: t.text().notNull(),
    id: t.text().primaryKey(),
    log: t.text({ mode: "json" }).$type<JsonObject>().notNull(),
    mockId: t
      .text()
      .notNull()
      .references(() => mock.id, { onDelete: "cascade" }),
    prompt: t.text().notNull(),
    result: t.text(),
    scenario: t.text(),
    status: t.integer().notNull(),
    version: t.integer().notNull(),
  }),
  (table) => [
    index("mock_request_mock_at_idx").on(table.mockId, table.at),
    index("mock_request_at_idx").on(table.at),
  ],
);

/** What a hosted mock remembers of a conversation: sequence counters, earlier responses, eve sessions. */
export const mockConversation = snakeCase.table(
  "mock_conversation",
  (t) => ({
    conversationId: t.text().notNull(),
    key: t.text().notNull(),
    mockId: t
      .text()
      .notNull()
      .references(() => mock.id, { onDelete: "cascade" }),
    updatedAt: t.integer({ mode: "timestamp_ms" }).notNull(),
    value: t.text({ mode: "json" }).notNull(),
  }),
  (table) => [
    primaryKey({ columns: [table.mockId, table.conversationId, table.key] }),
    index("mock_conversation_mock_updated_idx").on(table.mockId, table.updatedAt),
    index("mock_conversation_updated_idx").on(table.updatedAt),
  ],
);

/** A project key. Only its SHA-256 is stored; `start` is what the dashboard shows of it. */
export const apiKey = snakeCase.table(
  "api_key",
  (t) => ({
    createdAt: t
      .integer({ mode: "timestamp" })
      .$defaultFn(() => new Date())
      .notNull(),
    hash: t.text().notNull().unique(),
    id: t
      .text()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    lastUsedAt: t.integer({ mode: "timestamp" }),
    name: t.text().notNull(),
    organizationId: t
      .text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    scopes: t.text({ mode: "json" }).$type<string[]>().notNull(),
    start: t.text().notNull(),
    userId: t.text().references(() => user.id, { onDelete: "cascade" }),
  }),
  (table) => [index("api_key_organization_idx").on(table.organizationId)],
);

export const waitlist = snakeCase.table("waitlist", (t) => ({
  email: t.text(),
  id: t
    .text()
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  source: t.text(),
  userId: t.text().references(() => user.id),
}));
