import { isNumber } from "./guards.ts";
import type { JsonValue } from "./types.ts";

/**
 * What a mock remembers between requests: how far each `sequence` has got, and the turns behind a
 * Responses `previous_response_id`. Back it with shared storage where requests of one conversation
 * can land on different machines.
 */
export interface ConversationStore {
  /** Adds one to the counter and resolves what it was before, 0 the first time. */
  count: (conversationId: string, key: string) => Promise<number>;
  get: (conversationId: string, key: string) => Promise<JsonValue | undefined>;
  set: (conversationId: string, key: string, value: JsonValue) => Promise<void>;
  /** Forgets one conversation, or all of them. */
  reset: (conversationId?: string) => Promise<void>;
}

/** Keeps conversations in this process. */
export const createMemoryStore = () => {
  const conversations = new Map<string, Map<string, JsonValue>>();

  const open = (conversationId: string) => {
    const conversation = conversations.get(conversationId) ?? new Map<string, JsonValue>();
    conversations.set(conversationId, conversation);

    return conversation;
  };

  const store: ConversationStore = {
    async count(conversationId, key) {
      const conversation = open(conversationId);
      const value = conversation.get(key);
      const count = isNumber(value) ? value : 0;
      conversation.set(key, count + 1);

      return await Promise.resolve(count);
    },
    async get(conversationId, key) {
      return await Promise.resolve(conversations.get(conversationId)?.get(key));
    },
    async reset(conversationId) {
      if (conversationId === undefined) {
        conversations.clear();
      } else {
        conversations.delete(conversationId);
      }

      await Promise.resolve();
    },
    async set(conversationId, key, value) {
      open(conversationId).set(key, value);
      await Promise.resolve();
    },
  };

  return store;
};
