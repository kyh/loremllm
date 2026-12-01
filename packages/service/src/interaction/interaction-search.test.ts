import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { mockInteraction } from "@repo/db/drizzle-schema";

import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createCollection, createOrganization } from "../test-support/organization.test-utils.ts";
import { findSimilarInteractions } from "./interaction-search.ts";

const DIMENSIONS = 1536;

const unitVector = (...axes: number[]) =>
  Array.from({ length: DIMENSIONS }, (_, index) => (axes.includes(index) ? 1 : 0));

const addInteraction = async (collectionId: string, title: string, vector: number[] | null) => {
  await db
    .insert(mockInteraction)
    .values({ collectionId, input: title, output: title, title, vector });
};

describe("findSimilarInteractions", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("ranks a collection's interactions by cosine similarity to the embedding", async () => {
    const organization = await createOrganization("acme");
    const collection = await createCollection(organization.id, { publicId: "demo" });
    await addInteraction(collection.id, "orthogonal", unitVector(1));
    await addInteraction(collection.id, "exact", unitVector(0));
    await addInteraction(collection.id, "halfway", unitVector(0, 1));

    const matches = await findSimilarInteractions(db, {
      collectionId: collection.id,
      embedding: unitVector(0),
      limit: 10,
    });

    assert.deepEqual(
      matches.map((match) => match.title),
      ["exact", "halfway", "orthogonal"],
    );
    assert.deepEqual(
      matches.map((match) => match.similarity.toFixed(3)),
      [1, Math.SQRT1_2, 0].map((similarity) => similarity.toFixed(3)),
    );
  });

  test("returns at most `limit` matches, never one without a vector or from another collection", async () => {
    const organization = await createOrganization("acme");
    const collection = await createCollection(organization.id, { publicId: "demo" });
    const other = await createCollection(organization.id, { publicId: "other" });
    await addInteraction(collection.id, "exact", unitVector(0));
    await addInteraction(collection.id, "halfway", unitVector(0, 1));
    await addInteraction(collection.id, "no vector", null);
    await addInteraction(other.id, "elsewhere", unitVector(0));

    const search = { collectionId: collection.id, embedding: unitVector(0) };

    const best = await findSimilarInteractions(db, { ...search, limit: 1 });
    const all = await findSimilarInteractions(db, { ...search, limit: 10 });

    assert.deepEqual(
      best.map((match) => match.title),
      ["exact"],
    );
    assert.deepEqual(
      all.map((match) => match.title),
      ["exact", "halfway"],
    );
  });
});
