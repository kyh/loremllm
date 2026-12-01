import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { createRouterClient } from "@orpc/server";

import type { ORPCContext } from "./orpc.ts";
import { appRouter } from "./root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "./test-support/db-suite.test-utils.ts";
import {
  addMember,
  createOrganization,
  createOwner,
  createSignedInContext,
} from "./test-support/organization.test-utils.ts";

const clientFor = (context: ORPCContext) => createRouterClient(appRouter, { context });

describe("procedure middleware without a database", () => {
  const anonymous = clientFor({ clientIp: undefined, db, session: null });

  test("rejects unauthenticated callers before validating input or looking up a membership", async (t) => {
    const findMember = t.mock.method(db.query.member, "findFirst");

    await assert.rejects(anonymous.collection.create({ name: "" }), { code: "UNAUTHORIZED" });
    await assert.rejects(
      anonymous.interaction.create({ collectionId: "c", input: "", output: "o" }),
      { code: "UNAUTHORIZED" },
    );
    assert.equal(findMember.mock.callCount(), 0);
  });

  test("validates a public procedure's input without a session", async () => {
    await assert.rejects(anonymous.interaction.query({ publicId: "demo", query: "" }), {
      code: "BAD_REQUEST",
    });
  });
});

describe("procedure middleware", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("resolves the active organization before validating input", async () => {
    const stranger = await createSignedInContext("stranger@example.com");

    await assert.rejects(clientFor(stranger).collection.create({ name: "" }), {
      code: "FORBIDDEN",
    });
  });

  test("refuses a session whose active organization the user is no member of", async () => {
    const acme = await createOwner("acme");
    const globex = await createOrganization("globex");
    const stale = await createSignedInContext("former@globex.example", globex.id);
    await addMember(stale, acme.organization.id, "member");

    await assert.rejects(clientFor(stale).collection.list(), { code: "FORBIDDEN" });
  });

  test("falls back to the first membership and persists it as the active organization", async () => {
    const acme = await createOrganization("acme");
    const context = await createSignedInContext("new@acme.example");
    await addMember(context, acme.id);

    await assert.rejects(clientFor(context).collection.create({ name: "" }), {
      code: "BAD_REQUEST",
    });

    const stored = await db.query.session.findFirst({
      where: { id: context.session.session.id },
    });

    assert.equal(stored?.activeOrganizationId, acme.id);
  });

  test("rejects invalid input once the session and organization resolve", async () => {
    const { context } = await createOwner("acme");
    const owner = clientFor(context);

    await assert.rejects(owner.collection.create({ name: "" }), { code: "BAD_REQUEST" });
    await assert.rejects(owner.interaction.create({ collectionId: "c", input: "", output: "o" }), {
      code: "BAD_REQUEST",
    });
  });

  test("scopes what a handler stores and returns to the caller's organization", async () => {
    const acme = await createOwner("acme");
    const globex = await createOwner("globex");

    const created = await clientFor(acme.context).collection.create({ name: "Acme bot" });

    const stored = await db.query.mockCollection.findFirst({ where: { id: created.id } });
    assert.equal(stored?.organizationId, acme.organization.id);
    const listed = await clientFor(acme.context).collection.list();

    assert.deepEqual(
      listed.map((collection) => collection.id),
      [created.id],
    );
    assert.deepEqual(await clientFor(globex.context).collection.list(), []);
    await assert.rejects(clientFor(globex.context).collection.byId({ collectionId: created.id }), {
      code: "NOT_FOUND",
    });
  });
});
