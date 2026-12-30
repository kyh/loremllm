import type { EveSessionStore } from "@loremllm/eve";
import { parseEveSessionRecord } from "@loremllm/eve";
import { and, desc, eq, lt, notInArray, sql } from "@repo/db";
import type { Db } from "@repo/db/drizzle-client";
import { mockConversation } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import type { ConversationStore } from "loremllm";
import { z } from "zod";

const EVE_KEY = "eve";

const MAX_VALUE_CHARS = 256 * 1024;
const MAX_ROWS_PER_MOCK = 2000;

/** How long a conversation is remembered after its last request. */
export const CONVERSATION_MS = 24 * 60 * 60 * 1000;

const jsonValue = z.json();

const rowOf = (mockId: string, conversationId: string, key: string) =>
  and(
    eq(mockConversation.mockId, mockId),
    eq(mockConversation.conversationId, conversationId),
    eq(mockConversation.key, key),
  );

const readValue = async (db: Db, mockId: string, conversationId: string, key: string) => {
  const row = await db.query.mockConversation.findFirst({
    where: {
      conversationId,
      key,
      mockId,
      updatedAt: { gte: new Date(Date.now() - CONVERSATION_MS) },
    },
  });

  return jsonValue.safeParse(row?.value).data;
};

/** Forgets one of a mock's conversations, or all of them. */
export const resetConversations = async (db: Db, mockId: string, conversationId?: string) => {
  await db
    .delete(mockConversation)
    .where(
      and(
        eq(mockConversation.mockId, mockId),
        conversationId === undefined
          ? undefined
          : eq(mockConversation.conversationId, conversationId),
      ),
    );
};

/** What one hosted mock remembers between requests, which can land on different machines. */
export const createConversationStore = (db: Db, mockId: string) =>
  ({
    async count(conversationId, key) {
      const updatedAt = new Date();

      const [row] = await db
        .insert(mockConversation)
        .values({ conversationId, key, mockId, updatedAt, value: 1 })
        .onConflictDoUpdate({
          set: {
            updatedAt,
            value: sql`cast(cast(${mockConversation.value} as integer) + 1 as text)`,
          },
          target: [mockConversation.mockId, mockConversation.conversationId, mockConversation.key],
        })
        .returning({ value: mockConversation.value });

      return z.number().parse(row?.value) - 1;
    },
    async get(conversationId, key) {
      return await readValue(db, mockId, conversationId, key);
    },
    async reset(conversationId) {
      await resetConversations(db, mockId, conversationId);
    },
    async set(conversationId, key, value) {
      if (JSON.stringify(value).length > MAX_VALUE_CHARS) {
        return;
      }

      const updatedAt = new Date();

      await db
        .insert(mockConversation)
        .values({ conversationId, key, mockId, updatedAt, value })
        .onConflictDoUpdate({
          set: { updatedAt, value },
          target: [mockConversation.mockId, mockConversation.conversationId, mockConversation.key],
        });
    },
  }) satisfies ConversationStore;

/** The eve sessions of one hosted mock, kept beside its other conversations. */
export const createHostedEveStore = (db: Db, mockId: string) =>
  ({
    async get(sessionId) {
      const record = await readValue(db, mockId, sessionId, EVE_KEY);

      return record === undefined ? undefined : parseEveSessionRecord(record);
    },
    async set(sessionId, record) {
      if (JSON.stringify(record).length > MAX_VALUE_CHARS * 4) {
        throw new ORPCError("PAYLOAD_TOO_LARGE", {
          message: "This eve session is too long to go on. Start a new one.",
        });
      }

      const updatedAt = new Date();

      if (record.turnCount > 1) {
        const saved = await db
          .update(mockConversation)
          .set({ updatedAt, value: record })
          .where(
            and(
              rowOf(mockId, sessionId, EVE_KEY),
              sql`json_extract(${mockConversation.value}, '$.turnCount') = ${record.turnCount - 1}`,
            ),
          )
          .returning({ key: mockConversation.key });

        return saved.length > 0;
      }

      await db
        .insert(mockConversation)
        .values({ conversationId: sessionId, key: EVE_KEY, mockId, updatedAt, value: record });

      return true;
    },
  }) satisfies EveSessionStore;

/** Deletes what expired in every mock, and what one mock holds beyond its share. */
export const pruneConversations = async (db: Db, mockId: string) => {
  await db
    .delete(mockConversation)
    .where(lt(mockConversation.updatedAt, new Date(Date.now() - CONVERSATION_MS)));

  const kept = db
    .select({ id: sql`rowid` })
    .from(mockConversation)
    .where(eq(mockConversation.mockId, mockId))
    .orderBy(desc(mockConversation.updatedAt))
    .limit(MAX_ROWS_PER_MOCK);

  await db
    .delete(mockConversation)
    .where(and(eq(mockConversation.mockId, mockId), notInArray(sql`rowid`, kept)));
};
