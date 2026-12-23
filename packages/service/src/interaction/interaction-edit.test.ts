import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { mockInteraction } from "@repo/db/drizzle-schema";

import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createCollection, createOrganization } from "../test-support/organization.test-utils.ts";
import { planEdit, saveEdit } from "./interaction-edit.ts";
import { findSimilarInteractions } from "./interaction-search.ts";

const DIMENSIONS = 1536;

const unitVector = (axis: number) =>
  Array.from({ length: DIMENSIONS }, (_, index) => (index === axis ? 1 : 0));

const storeInteraction = async () => {
  const organization = await createOrganization("acme");
  const collection = await createCollection(organization.id, { publicId: "demo" });

  const [created] = await db
    .insert(mockInteraction)
    .values({
      collectionId: collection.id,
      input: "is it sunny?",
      output: "yes",
      title: "Weather",
      vector: unitVector(0),
    })
    .returning({ id: mockInteraction.id });

  assert.ok(created);

  return {
    collectionId: collection.id,
    description: null,
    id: created.id,
    input: "is it sunny?",
    output: "yes",
    title: "Weather",
  };
};

const storedNow = async (collectionId: string, embedding: number[]) => {
  const [match] = await findSimilarInteractions(db, { collectionId, embedding, limit: 1 });
  assert.ok(match);

  return {
    input: match.input,
    output: match.output,
    similarity: match.similarity,
    title: match.title,
  };
};

describe("two edits of one interaction, both from the same read", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("a new answer keeps the question, and the vector for it, that the other edit saved", async () => {
    const read = await storeInteraction();
    const question = planEdit(read, { ...read, input: "reset my password" });
    const answer = planEdit(read, { ...read, output: "no" });

    assert.equal(question.embeddingText, "Weather  reset my password");
    assert.equal(answer.embeddingText, null);
    await saveEdit(db, read, { changes: question.changes, embedding: unitVector(1) });
    await saveEdit(db, read, { changes: answer.changes, embedding: null });

    assert.deepEqual(await storedNow(read.collectionId, unitVector(1)), {
      input: "reset my password",
      output: "no",
      similarity: 1,
      title: "Weather",
    });
  });

  test("a new title embedded with the old question is not saved over a new question", async () => {
    const read = await storeInteraction();
    const question = planEdit(read, { input: "reset my password" });
    const title = planEdit(read, { title: "Forecast" });

    await saveEdit(db, read, { changes: question.changes, embedding: unitVector(1) });
    const refused = await saveEdit(db, read, { changes: title.changes, embedding: unitVector(2) });

    assert.equal(refused, undefined);
    assert.deepEqual(await storedNow(read.collectionId, unitVector(1)), {
      input: "reset my password",
      output: "yes",
      similarity: 1,
      title: "Weather",
    });
  });

  test("a description can be set and cleared, and moves the vector each time", async () => {
    const read = await storeInteraction();
    const added = planEdit(read, { description: "Small talk" });
    assert.equal(added.embeddingText, "Weather Small talk is it sunny?");
    const saved = await saveEdit(db, read, { changes: added.changes, embedding: unitVector(1) });
    assert.equal(saved?.description, "Small talk");

    const described = { ...read, description: "Small talk" };
    const cleared = planEdit(described, { description: null });
    assert.equal(cleared.embeddingText, "Weather  is it sunny?");

    const again = await saveEdit(db, described, {
      changes: cleared.changes,
      embedding: unitVector(2),
    });

    assert.equal(again?.description, null);
  });
});
