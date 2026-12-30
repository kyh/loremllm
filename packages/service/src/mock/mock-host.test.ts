import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createRouterClient } from "@orpc/server";
import { db } from "@repo/db/drizzle-client";
import { mockConversation, mockRequest } from "@repo/db/drizzle-schema";
import { rateLimit } from "@repo/db/drizzle-schema-auth";
import type { Reply, Scenario } from "loremllm";
import { defineMock, error, fault, sequence, serializeMock, text, toolCall } from "loremllm";
import { z } from "zod";

import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createOwner } from "../test-support/organization.test-utils.ts";
import { answerMockRequest } from "./mock-host.ts";

type Owner = Awaited<ReturnType<typeof createOwner>>;

const clientFor = (owner: Owner) => createRouterClient(appRouter, { context: owner.context });

const publishBot = async (
  owner: Owner,
  scenarios: Scenario[],
  visibility: "private" | "public" = "public",
) =>
  await clientFor(owner).mock.create({
    definition: serializeMock(defineMock("bot", { scenarios, visibility })),
  });

interface Ask {
  headers?: Record<string, string>;
  mock?: string;
  path?: string;
  body?: object;
  method?: string;
}

const deferred: Promise<void>[] = [];

const ask = async (prompt: string, options: Ask = {}) => {
  const { method = "POST", mock = "bot", path = "/v1/chat/completions" } = options;
  const body = options.body ?? { messages: [{ content: prompt, role: "user" }], model: "gpt-4.1" };

  const response = await answerMockRequest(
    new Request(`https://loremllm.test/m/acme/${mock}${path}`, {
      body: method === "POST" ? JSON.stringify(body) : null,
      headers: { "loremllm-latency": "none", ...options.headers },
      method,
    }),
    { mock, path, project: "acme" },
    (task) => {
      deferred.push(task());
    },
  );

  return response;
};

const settle = async () => {
  await Promise.all(deferred.splice(0));
};

const chatAnswer = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })),
});

const contentOf = async (response: Response) =>
  chatAnswer.parse(await response.json()).choices[0]?.message.content;

const when = (prompt: string, reply: Reply) => ({ reply, when: { prompt } }) satisfies Scenario;

describe("a hosted mock", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("answers anyone when it's public, with its version, and keeps the request", async () => {
    const acme = await createOwner("acme");
    await publishBot(acme, [{ name: "hello", reply: text("Hi {{lastUserMessage}}") }]);

    const response = await ask("Kai", {
      headers: { authorization: "Bearer sk-theirs", "x-forwarded-for": "203.0.113.9" },
    });

    assert.equal(response.headers.get("loremllm-version"), "1");
    assert.equal(response.headers.get("loremllm-scenario"), "hello");
    assert.equal(await contentOf(response), "Hi Kai");
    await settle();
    const [stored] = await db.select().from(mockRequest);
    assert.equal(stored?.scenario, "hello");
    assert.equal(stored?.prompt, "Kai");
    assert.doesNotMatch(JSON.stringify(stored), /sk-theirs|203\.0\.113/u);
  });

  test("answers only its own project's keys when it's private", async () => {
    const acme = await createOwner("acme");
    const globex = await createOwner("globex");
    await publishBot(acme, [{ reply: text("Hi") }], "private");

    const keyOf = async (owner: Owner, scope: "mocks:call" | "requests:read") => {
      const { key } = await clientFor(owner).apiKey.create({ name: scope, scopes: [scope] });

      return key;
    };

    const calls = await keyOf(acme, "mocks:call");
    const reads = await keyOf(acme, "requests:read");
    const theirs = await keyOf(globex, "mocks:call");

    const asBearer = await ask("a", { headers: { authorization: `Bearer ${calls}` } });
    const asApiKey = await ask("a", { headers: { "x-api-key": calls } });
    assert.deepEqual([asBearer.status, asApiKey.status], [200, 200]);
    await assert.rejects(ask("a"), { code: "UNAUTHORIZED" });
    await assert.rejects(ask("a", { headers: { "x-api-key": `${calls}x` } }), {
      code: "UNAUTHORIZED",
    });
    await assert.rejects(ask("a", { headers: { "x-api-key": reads } }), { code: "FORBIDDEN" });
    await assert.rejects(ask("a", { headers: { "x-api-key": theirs } }), { code: "FORBIDDEN" });

    const [key] = await clientFor(acme).apiKey.list();
    await clientFor(acme).apiKey.revoke({ id: key?.id ?? "" });
    await settle();
  });

  test("a revoked key stops working at once", async () => {
    const acme = await createOwner("acme");
    await publishBot(acme, [{ reply: text("Hi") }], "private");
    const { id, key } = await clientFor(acme).apiKey.create({ name: "a", scopes: ["mocks:call"] });
    await clientFor(acme).apiKey.revoke({ id });
    await assert.rejects(ask("a", { headers: { "x-api-key": key } }), { code: "UNAUTHORIZED" });
  });

  test("answers from the latest version, or the one a request pins", async () => {
    const acme = await createOwner("acme");
    const { definition } = await publishBot(acme, [{ reply: text("one") }]);

    await clientFor(acme).mock.replace({
      definition: { ...definition, scenarios: [{ reply: { text: "two", type: "text" } }] },
      mock: "bot",
    });

    assert.equal(await contentOf(await ask("a")), "two");
    assert.equal(await contentOf(await ask("a", { mock: "bot@1" })), "one");
    assert.equal(await contentOf(await ask("a", { headers: { "loremllm-version": "1" } })), "one");
    await assert.rejects(ask("a", { mock: "bot@9" }), { code: "NOT_FOUND" });
    await assert.rejects(ask("a", { mock: "bot@x" }), { code: "BAD_REQUEST" });
    await assert.rejects(ask("a", { mock: "other" }), { code: "NOT_FOUND" });
    await settle();
  });

  test("moves a sequence on across requests, however many arrive at once, until it's reset", async () => {
    const acme = await createOwner("acme");
    await publishBot(acme, [{ reply: sequence(text("1"), text("2"), text("3")) }]);

    const answers = await Promise.all(
      [1, 2, 3].map(async () => (await contentOf(await ask("a"))) ?? ""),
    );

    assert.deepEqual(answers.toSorted(), ["1", "2", "3"]);
    await clientFor(acme).mock.resetConversations({ mock: "bot" });
    assert.equal(await contentOf(await ask("a")), "1");
    await settle();
  });

  test("continues a Responses conversation by its id", async () => {
    const acme = await createOwner("acme");
    await publishBot(acme, [
      { reply: text("second"), when: { turn: 2 } },
      { reply: text("first") },
    ]);
    const path = "/v1/responses";
    const first = await ask("", { body: { input: "a", model: "m" }, path });
    const { id } = z.object({ id: z.string() }).parse(await first.json());

    const second = await ask("", {
      body: { input: "b", model: "m", previous_response_id: id },
      path,
    });

    assert.match(await second.text(), /second/u);
    await settle();
  });

  test("holds an eve session", async () => {
    const acme = await createOwner("acme");
    await publishBot(acme, [{ reply: text("again"), when: { turn: 2 } }, { reply: text("hello") }]);
    const session = "/eve/v1/session";
    const started = await ask("", { body: { message: "a" }, path: session });
    assert.equal(started.status, 202);
    const id = started.headers.get("x-eve-session-id") ?? "";
    await started.text();
    const next = await ask("", { body: { message: "b" }, path: `${session}/${id}` });
    assert.equal(next.status, 200);

    const stream = await ask("", {
      headers: { "loremllm-latency": "none" },
      method: "GET",
      path: `${session}/${id}/stream`,
    });

    assert.match(await stream.text(), /hello[\s\S]*again/u);
    assert.equal(await db.$count(mockConversation), 1);
    await settle();
  });

  test("stops a RegExp that never ends, and an oversized request", async () => {
    const acme = await createOwner("acme");
    await publishBot(acme, [{ reply: text("x"), when: { prompt: /^(?:a+)+$/u } }]);
    const startedAt = performance.now();
    const response = await ask(`${"a".repeat(60)}!`);
    assert.equal(response.status, 500);
    assert.match(await response.text(), /too long/u);
    assert.ok(performance.now() - startedAt < 2000);
    await assert.rejects(ask("a".repeat(4 * 1024 * 1024)), { code: "PAYLOAD_TOO_LARGE" });
    await settle();
  });

  test("plays scripted errors and faults", async () => {
    const acme = await createOwner("acme");

    await publishBot(acme, [
      when("limit", error(429, { retryAfter: 3 })),
      when("cut", fault("abort")),
      when("tool", toolCall("find", { id: 1 })),
    ]);

    const limited = await ask("limit");
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("retry-after"), "3");
    assert.equal(limited.headers.get("loremllm-limit"), null);
    const cut = await ask("cut");
    await assert.rejects(cut.text());
    const unmatched = await ask("nothing");
    assert.equal(unmatched.status, 404);
    await settle();
  });

  test("counts against its project's limit, but never a caller it refuses", async () => {
    const acme = await createOwner("acme");
    await publishBot(acme, [{ reply: text("Hi") }], "private");
    await assert.rejects(ask("a"), { code: "UNAUTHORIZED" });
    assert.deepEqual(await db.select().from(rateLimit), []);
    const { key } = await clientFor(acme).apiKey.create({ name: "a", scopes: ["mocks:call"] });

    await db.insert(rateLimit).values({
      count: 599,
      id: "acme",
      key: `project:${acme.organization.id}`,
      lastRequest: Date.now(),
    });
    const headers = { "x-api-key": key };
    const last = await ask("a", { headers });
    assert.equal(last.status, 200);
    await assert.rejects(ask("a", { headers }), { code: "TOO_MANY_REQUESTS" });
    await settle();
  });
});
