import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStaticEveHandler } from "@loremllm/eve";
import { z } from "zod";

import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createCollection, createOrganization } from "../test-support/organization.test-utils.ts";
import { createEveSessionStore, eveCollectionExists } from "./eve-session-store.ts";

const createdSession = z.object({ continuationToken: z.string(), sessionId: z.string() });

const startSession = async (publicId: string) => {
  const handler = createStaticEveHandler({
    async *mockResponse() {
      yield await Promise.resolve({ text: "hello back", type: "text" as const });
    },
    sessionStore: createEveSessionStore(publicId),
  });

  const response = await handler(
    new Request("http://localhost/eve/v1/session", {
      body: JSON.stringify({ message: "hello" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }),
  );

  assert.equal(response.status, 202);

  return createdSession.parse(await response.json());
};

describe("createEveSessionStore", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("tells a collection that exists from one that doesn't", async () => {
    const organization = await createOrganization("acme");
    await createCollection(organization.id, { publicId: "demo" });

    assert.equal(await eveCollectionExists("demo"), true);
    assert.equal(await eveCollectionExists("missing"), false);
  });

  test("keeps the session an eve handler creates, readable under its collection only", async () => {
    const organization = await createOrganization("acme");
    await createCollection(organization.id, { publicId: "demo" });
    await createCollection(organization.id, { publicId: "other" });

    const { continuationToken, sessionId } = await startSession("demo");

    const stored = await createEveSessionStore("demo").get(sessionId);
    assert.equal(stored?.continuationToken, continuationToken);
    assert.equal(stored?.turnCount, 1);
    assert.equal(await createEveSessionStore("other").get(sessionId), undefined);
  });

  test("replaces a session's record when it is set again", async () => {
    const organization = await createOrganization("acme");
    await createCollection(organization.id, { publicId: "demo" });
    const store = createEveSessionStore("demo");
    const { sessionId } = await startSession("demo");
    const first = await store.get(sessionId);
    assert.ok(first);

    await store.set(sessionId, { ...first, turnCount: first.turnCount + 1 });

    const replaced = await store.get(sessionId);
    assert.equal(replaced?.turnCount, first.turnCount + 1);
  });

  test("refuses the second of two turns that follow the same one", async () => {
    const organization = await createOrganization("acme");
    await createCollection(organization.id, { publicId: "demo" });
    const store = createEveSessionStore("demo");
    const { sessionId } = await startSession("demo");
    const first = await store.get(sessionId);
    assert.ok(first);

    const turnOf = (id: string) => ({
      ...first,
      messages: [...first.messages, { id, parts: [], role: "user" as const }],
      turnCount: 2,
    });

    const saved = await Promise.all([
      store.set(sessionId, turnOf("one")),
      store.set(sessionId, turnOf("other")),
    ]);

    assert.deepEqual(saved, [true, false]);
    const stored = await store.get(sessionId);
    assert.equal(stored?.messages.at(-1)?.id, "one");
  });
});
