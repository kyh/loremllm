import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createRouterClient } from "@orpc/server";
import { db } from "@repo/db/drizzle-client";
import { mock as mockTable, mockRequest, mockVersion } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";

import type { ApiKeyPrincipal } from "../api-key/api-key-store.ts";
import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createOwner } from "../test-support/organization.test-utils.ts";
import { fitLog, MAX_REQUESTS_PER_MOCK, pruneRequests, RETENTION_MS } from "./request-log.ts";

type Owner = Awaited<ReturnType<typeof createOwner>>;

const clientFor = (owner: Owner) => createRouterClient(appRouter, { context: owner.context });

const keyClientFor = (owner: Owner, scopes: ApiKeyPrincipal["scopes"]) =>
  createRouterClient(appRouter, {
    context: {
      apiKey: { id: "key", organizationId: owner.organization.id, scopes },
      db,
      session: null,
    },
  });

const reply = (text: string) => ({ reply: { text, type: "text" } });

const bot = { scenarios: [reply("Hi")], slug: "bot" };

const requestRow = (mockId: string, id: string, at: number) => ({
  at: new Date(at),
  conversationId: "c",
  durationMs: 1,
  endpoint: "openai-chat",
  id,
  log: { id },
  mockId,
  prompt: `Prompt ${id}`,
  scenario: id === "none" ? null : "hello",
  status: id === "none" ? 404 : 200,
  version: 1,
});

const createRequests = async (owner: Owner, rows: [id: string, at: number][]) => {
  await clientFor(owner).mock.create({ definition: bot });
  const stored = await db.query.mock.findFirst({ where: { slug: "bot" } });
  const mockId = stored?.id ?? "";
  await db.insert(mockRequest).values(rows.map(([id, at]) => requestRow(mockId, id, at)));

  return mockId;
};

const idsOf = (page: { requests: { id: string }[] }) => page.requests.map(({ id }) => id);

describe("mock procedures", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("publish a version per change, and none for the same definition", async () => {
    const { mock } = clientFor(await createOwner("acme"));
    const created = await mock.create({ definition: bot });
    assert.equal(created.path, "/m/acme/bot");
    assert.equal(created.visibility, "private");
    const unchanged = await mock.replace({ definition: created.definition, mock: "bot" });
    assert.equal(unchanged.version, 1);

    const changed = await mock.replace({
      baseVersion: 1,
      definition: { ...bot, scenarios: [reply("Bye")] },
      mock: "bot",
    });

    assert.equal(changed.version, 2);
    await assert.rejects(mock.replace({ baseVersion: 1, definition: bot, mock: "bot" }), {
      code: "CONFLICT",
    });
    const shown = await mock.update({ changes: { visibility: "public" }, mock: "bot" });
    assert.deepEqual([shown.version, shown.visibility], [2, "public"]);
    const restored = await mock.restore({ mock: "bot", version: 1 });
    assert.deepEqual([restored.version, restored.visibility], [3, "public"]);
    assert.deepEqual(restored.definition.scenarios, bot.scenarios);
    const versions = await mock.versions({ mock: "bot" });

    assert.deepEqual(
      versions.map(({ version }) => version),
      [3, 2, 1],
    );
  });

  test("drop a field set to null, and refuse what isn't a mock", async () => {
    const { mock } = clientFor(await createOwner("acme"));
    await mock.create({ definition: { ...bot, model: "gpt-4.1" } });
    const updated = await mock.update({ changes: { model: null }, mock: "bot" });
    assert.equal(updated.definition.model, undefined);

    const refused = [
      { ...bot, slug: "Bad Slug" },
      { ...bot, slug: "a".repeat(65) },
      { ...bot, scenarios: [{ reply: { text: "x", type: "nope" } }] },
      { ...bot, scenarios: [{ ...reply("x"), when: { anyOf: [{ prompt: { regex: "(" } }] } }] },
      { ...bot, scenarios: Array.from({ length: 101 }, () => reply("x")) },
      { ...bot, scenarios: [reply("x".repeat(300_000))] },
    ];

    await Promise.all(
      refused.map(async (definition) => {
        await assert.rejects(mock.create({ definition: { ...definition } }), {
          code: "BAD_REQUEST",
        });
      }),
    );
    await assert.rejects(mock.replace({ definition: bot, mock: "other" }), { code: "BAD_REQUEST" });
    await assert.rejects(mock.create({ definition: bot }), { code: "CONFLICT" });
  });

  test("keep each project's mocks to itself", async () => {
    const acme = await createOwner("acme");
    const globex = clientFor(await createOwner("globex"));
    await clientFor(acme).mock.create({ definition: bot });
    assert.deepEqual(await globex.mock.list(), []);

    await Promise.all(
      [
        async () => await globex.mock.byId({ mock: "bot" }),
        async () => await globex.mock.delete({ mock: "bot" }),
        async () => await globex.mock.versions({ mock: "bot" }),
        async () => await globex.mock.requests({ mock: "bot" }),
        async () => await globex.mock.request({ id: "a", mock: "bot" }),
        async () => await globex.mock.resetConversations({ mock: "bot" }),
      ].map(async (call) => {
        await assert.rejects(call, { code: "NOT_FOUND" });
      }),
    );
    await assert.rejects(globex.mock.update({ changes: {}, mock: "bot" }), { code: "NOT_FOUND" });
    await assert.rejects(globex.mock.restore({ mock: "bot", version: 1 }), { code: "NOT_FOUND" });
    await globex.mock.create({ definition: bot });
    await globex.mock.delete({ mock: "bot" });
    const kept = await clientFor(acme).mock.list();
    assert.equal(kept.length, 1);
    assert.equal(await db.$count(mockVersion), 1);
  });

  test("hold at most 20 mocks a project", async () => {
    const acme = await createOwner("acme");

    await db.insert(mockTable).values(
      Array.from({ length: 20 }, (_item, index) => ({
        organizationId: acme.organization.id,
        slug: `bot-${index}`,
      })),
    );
    await assert.rejects(clientFor(acme).mock.create({ definition: bot }), { code: "CONFLICT" });
    await assert.rejects(clientFor(acme).mock.replace({ definition: bot, mock: "bot" }), {
      code: "CONFLICT",
    });
  });

  test("leave a mock its config file manages to that file, until the dashboard takes it over", async () => {
    const acme = await createOwner("acme");
    const pushed = keyClientFor(acme, ["mocks:write"]);
    const { mock } = clientFor(acme);
    await pushed.mock.replace({ definition: bot, managedBy: "config", mock: "bot" });
    const changes = { model: "gpt-4.1" };
    await assert.rejects(mock.update({ changes, mock: "bot" }), { code: "CONFLICT" });
    await assert.rejects(mock.restore({ mock: "bot", version: 1 }), { code: "CONFLICT" });
    await mock.update({ changes: {}, managedBy: "dashboard", mock: "bot" });
    const taken = await mock.update({ changes, mock: "bot" });
    assert.equal(taken.version, 2);
  });

  test("do what a key's scopes and a member's role allow, and nothing else", async () => {
    const acme = await createOwner("acme");
    await clientFor(acme).mock.create({ definition: bot });
    const caller = keyClientFor(acme, ["mocks:call"]);
    const readable = await caller.mock.byId({ mock: "bot" });
    assert.equal(readable.slug, "bot");
    await assert.rejects(caller.mock.delete({ mock: "bot" }), { code: "FORBIDDEN" });
    await assert.rejects(caller.mock.requests({ mock: "bot" }), { code: "FORBIDDEN" });
    await assert.rejects(caller.apiKey.list(), { code: "FORBIDDEN" });
    await assert.rejects(caller.collection.list(), { code: "UNAUTHORIZED" });
    const minter = keyClientFor(acme, ["keys:write"]);

    await assert.rejects(minter.apiKey.create({ name: "a", scopes: ["mocks:write"] }), {
      code: "FORBIDDEN",
    });

    await db.update(member).set({ role: "viewer" });
    const viewer = clientFor(acme);
    const seen = await viewer.mock.list();
    assert.equal(seen.length, 1);
    await assert.rejects(viewer.mock.delete({ mock: "bot" }), { code: "FORBIDDEN" });
    await assert.rejects(viewer.apiKey.create({ name: "a", scopes: ["mocks:call"] }), {
      code: "FORBIDDEN",
    });
  });

  test("page through requests and filter them", async () => {
    const acme = await createOwner("acme");
    const now = Date.now();

    await createRequests(acme, [
      ["a", now - 3000],
      ["b", now - 2000],
      ["c", now - 2000],
      ["none", now - 1000],
      ["old", now - RETENTION_MS - 1000],
    ]);
    const { mock } = clientFor(acme);
    const first = await mock.requests({ limit: 2, mock: "bot" });
    assert.deepEqual(idsOf(first), ["none", "c"]);
    const second = await mock.requests({ before: first.next ?? "", limit: 2, mock: "bot" });
    assert.deepEqual([idsOf(second), second.next], [["b", "a"], null]);
    assert.deepEqual(idsOf(await mock.requests({ mock: "bot", unmatched: true })), ["none"]);
    assert.deepEqual(idsOf(await mock.requests({ mock: "bot", prompt: "PROMPT B" })), ["b"]);
    assert.deepEqual(idsOf(await mock.requests({ mock: "bot", status: 404 })), ["none"]);
    const { log } = await mock.request({ id: "a", mock: "bot" });
    assert.deepEqual(log, { id: "a" });
    await assert.rejects(mock.request({ id: "old", mock: "bot" }), { code: "NOT_FOUND" });
    await assert.rejects(mock.requests({ before: "x", mock: "bot" }), { code: "BAD_REQUEST" });
  });

  test("delete requests past their retention or their mock's share", async () => {
    const acme = await createOwner("acme");
    const now = Date.now();

    const mockId = await createRequests(
      acme,
      Array.from({ length: MAX_REQUESTS_PER_MOCK + 5 }, (_item, index) => [
        `r${index}`,
        now + index,
      ]),
    );

    await db.insert(mockRequest).values(requestRow(mockId, "old", now - RETENTION_MS - 1000));
    await pruneRequests(db, mockId);
    const left = await db.select({ id: mockRequest.id }).from(mockRequest);
    assert.equal(left.length, MAX_REQUESTS_PER_MOCK);
    assert.ok(!left.some(({ id }) => id === "old" || id === "r0"));
  });

  test("test a draft without keeping anything", async () => {
    const { mock } = clientFor(await createOwner("acme"));

    const log = await mock.test({
      definition: {
        ...bot,
        scenarios: [
          { ...reply("Refunded"), name: "refunded", when: { toolResult: "refund" } },
          { ...reply("Hello"), name: "hello" },
        ],
      },
      prompt: "refund me",
      toolResult: { name: "refund", output: { ok: true } },
    });

    assert.equal(log.scenario, "refunded");
    assert.deepEqual(await db.select().from(mockRequest), []);
  });
});

test("a stored log is trimmed until it fits", () => {
  const log: Parameters<typeof fitLog>[0] = {
    at: "2026-01-01T00:00:00.000Z",
    chunks: Array.from({ length: 5000 }, (_item, index) => ({ atMs: index, data: "x".repeat(99) })),
    error: undefined,
    id: "req_1",
    parts: [{ text: "y".repeat(2_000_000), type: "text" }],
    request: {
      conversationId: "c",
      endpoint: "openai-chat",
      headers: {},
      lastUserMessage: "z".repeat(2_000_000),
      messages: [],
      metadata: {},
      model: "m",
      schema: undefined,
      stream: true,
      system: "",
      toolResults: [],
      tools: [],
      turn: 1,
    },
    result: undefined,
    scenario: "a",
    status: 200,
    trace: [],
    usage: undefined,
  };

  const fitted = fitLog(log);
  assert.equal(fitted.trimmed, true);
  assert.equal(fitted.scenario, "a");
  assert.ok(JSON.stringify(fitted).length <= 64 * 1024);
});
