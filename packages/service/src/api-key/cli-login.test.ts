import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { createRouterClient } from "@orpc/server";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, verification } from "@repo/db/drizzle-schema-auth";

import type { ORPCContext } from "../orpc.ts";
import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import {
  addMember,
  createOwner,
  createSignedInContext,
} from "../test-support/organization.test-utils.ts";
import { authenticateApiKey } from "./api-key-store.ts";

const SECRET = "a-secret-only-the-command-line-holds-0001";

const request = createHash("sha256").update(SECRET).digest("hex");

const clientFor = (context: ORPCContext) => createRouterClient(appRouter, { context });

const terminal = clientFor({ db, session: null });

const principalOf = async (key: string) =>
  await authenticateApiKey(db, new Headers({ authorization: `Bearer ${key}` }));

const claim = async () => {
  const answer = await terminal.apiKey.claimLogin({ secret: SECRET });
  assert.ok(answer.status === "approved");

  return answer;
};

describe("logging in from the command line", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("an approved login is worth one key, once, to whoever holds the secret", async () => {
    const { context, organization } = await createOwner("acme");

    assert.deepEqual(await terminal.apiKey.claimLogin({ secret: SECRET }), { status: "pending" });
    await clientFor(context).apiKey.approveLogin({ name: "laptop", request });
    assert.deepEqual(await db.query.apiKey.findMany(), []);
    assert.deepEqual(await terminal.apiKey.claimLogin({ secret: `${SECRET}x` }), {
      status: "pending",
    });

    const { key, project, scopes } = await claim();
    const principal = await principalOf(key);

    assert.equal(project, "acme");
    assert.deepEqual(scopes, ["mocks:call", "mocks:write", "requests:read", "keys:write"]);
    assert.equal(principal?.organizationId, organization.id);
    assert.deepEqual(await terminal.apiKey.claimLogin({ secret: SECRET }), { status: "pending" });
  });

  test("an approval lasts five minutes", async () => {
    const { context } = await createOwner("acme");
    await clientFor(context).apiKey.approveLogin({ name: "laptop", request });
    await db.update(verification).set({ expiresAt: new Date(Date.now() - 1) });

    assert.deepEqual(await terminal.apiKey.claimLogin({ secret: SECRET }), { status: "pending" });
  });

  test("the key does what the role allows when it is taken", async () => {
    const { organization } = await createOwner("acme");
    const context = await createSignedInContext("grace@example.com", organization.id);
    const seat = await addMember(context, organization.id, "admin");
    await clientFor(context).apiKey.approveLogin({ name: "laptop", request });
    await db.update(member).set({ role: "viewer" }).where(eq(member.id, seat.id));

    const { scopes } = await claim();
    assert.deepEqual(scopes, ["mocks:call", "requests:read"]);
  });

  test("someone removed before the key is taken gets none", async () => {
    const { organization } = await createOwner("acme");
    const context = await createSignedInContext("grace@example.com", organization.id);
    const seat = await addMember(context, organization.id, "editor");
    await clientFor(context).apiKey.approveLogin({ name: "laptop", request });
    await db.delete(member).where(eq(member.id, seat.id));

    await assert.rejects(terminal.apiKey.claimLogin({ secret: SECRET }), { code: "FORBIDDEN" });
    assert.deepEqual(await db.query.apiKey.findMany(), []);
  });

  test("logging in again on one machine replaces its key", async () => {
    const { context } = await createOwner("acme");
    const client = clientFor(context);
    await client.apiKey.approveLogin({ name: "laptop", request });
    const first = await claim();
    await client.apiKey.approveLogin({ name: "laptop", request });
    const second = await claim();

    assert.equal(await principalOf(first.key), null);
    assert.notEqual(await principalOf(second.key), null);
  });
});
