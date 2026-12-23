import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { createRouterClient } from "@orpc/server";

import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createCollection, createOwner } from "../test-support/organization.test-utils.ts";

describe("collection.update", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("a rename saved beside it does not make a private collection public again", async () => {
    const acme = await createOwner("acme");

    const { id } = await createCollection(acme.organization.id, {
      isPublic: true,
      publicId: "demo",
    });

    const { update } = createRouterClient(appRouter, { context: acme.context }).collection;

    await Promise.all([
      update({ collectionId: id, isPublic: false }),
      update({ collectionId: id, description: "Docs answers", name: "Docs" }),
    ]);

    const stored = await db.query.mockCollection.findFirst({ where: { id } });
    assert.equal(stored?.isPublic, false);
    assert.equal(stored?.name, "Docs");
    assert.equal(stored?.description, "Docs answers");
  });
});
