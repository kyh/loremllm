import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { eq } from "@repo/db";
import { mockCollection, mockInteraction } from "@repo/db/drizzle-schema";
import { createRouterClient } from "@orpc/server";

import type { ORPCContext } from "../orpc.ts";
import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createCollection, createOwner } from "../test-support/organization.test-utils.ts";

const clientFor = (context: ORPCContext) => createRouterClient(appRouter, { context });

const insertInteraction = async (collectionId: string) => {
  const [created] = await db
    .insert(mockInteraction)
    .values({ collectionId, input: "hi", output: "hello", title: "Greeting" })
    .returning({ id: mockInteraction.id });

  if (!created) {
    throw new Error("Interaction was not inserted");
  }

  return created;
};

describe("another organization's rows", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("are NOT_FOUND to every collection and interaction procedure, and stay untouched", async () => {
    const acme = await createOwner("acme");
    const globexOwner = await createOwner("globex");
    const globex = clientFor(globexOwner.context);
    const collection = await createCollection(acme.organization.id, { publicId: "acme-bot" });
    const interaction = await insertInteraction(collection.id);
    const notFound = { code: "NOT_FOUND" };

    await assert.rejects(globex.collection.byId({ collectionId: collection.id }), notFound);
    await assert.rejects(
      globex.collection.update({ collectionId: collection.id, name: "Mine now" }),
      notFound,
    );
    await assert.rejects(globex.collection.delete({ collectionId: collection.id }), notFound);
    await assert.rejects(
      globex.interaction.create({ collectionId: collection.id, input: "q", output: "a" }),
      notFound,
    );
    await assert.rejects(
      globex.interaction.update({ interactionId: interaction.id, output: "pwned" }),
      notFound,
    );
    await assert.rejects(globex.interaction.delete({ interactionId: interaction.id }), notFound);

    const stored = await db.query.mockCollection.findFirst({
      where: { id: collection.id },
      with: { interactions: { columns: { output: true } } },
    });

    assert.equal(stored?.name, "acme-bot");
    assert.deepEqual(stored?.interactions, [{ output: "hello" }]);
  });

  test("an owner's output-only edit is saved and bumps the collection", async () => {
    const acme = await createOwner("acme");
    const collection = await createCollection(acme.organization.id, { publicId: "acme-bot" });
    const interaction = await insertInteraction(collection.id);
    const longAgo = new Date(0);

    await db
      .update(mockCollection)
      .set({ updatedAt: longAgo })
      .where(eq(mockCollection.id, collection.id));

    const updated = await clientFor(acme.context).interaction.update({
      interactionId: interaction.id,
      output: "hey",
    });

    const stored = await db.query.mockCollection.findFirst({ where: { id: collection.id } });

    assert.equal(updated.output, "hey");
    assert.ok(stored && stored.updatedAt > longAgo);
  });

  test("an owner's delete removes the interaction and bumps the collection", async () => {
    const acme = await createOwner("acme");
    const collection = await createCollection(acme.organization.id, { publicId: "acme-bot" });
    const interaction = await insertInteraction(collection.id);
    const longAgo = new Date(0);

    await db
      .update(mockCollection)
      .set({ updatedAt: longAgo })
      .where(eq(mockCollection.id, collection.id));

    await clientFor(acme.context).interaction.delete({ interactionId: interaction.id });

    const stored = await db.query.mockCollection.findFirst({
      where: { id: collection.id },
      with: { interactions: { columns: { id: true } } },
    });

    assert.ok(stored);
    assert.deepEqual(stored.interactions, []);
    assert.ok(stored.updatedAt > longAgo);
  });
});
