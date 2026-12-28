import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";
import { createRouterClient } from "@orpc/server";

import type { ORPCContext } from "../orpc.ts";
import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import {
  createCollection,
  createOwner,
  createSignedInContext,
} from "../test-support/organization.test-utils.ts";

const clientFor = (context: ORPCContext) => createRouterClient(appRouter, { context });

const BLANK_QUERY = " ";

describe("interaction.query", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("reports a collection that does not exist", async () => {
    await assert.rejects(
      clientFor({ db, session: null }).interaction.query({
        publicId: "missing",
        query: "hi",
      }),
      { code: "NOT_FOUND", data: { missing: "collection" } },
    );
  });

  test("refuses a private collection to a session whose membership is gone", async () => {
    const acme = await createOwner("acme");
    await createCollection(acme.organization.id, { isPublic: false, publicId: "private-1" });
    const former = await createSignedInContext("former@acme.example", acme.organization.id);

    await assert.rejects(
      clientFor(former).interaction.query({ publicId: "private-1", query: "hi" }),
      { code: "FORBIDDEN" },
    );
  });

  test("refuses a private collection to anonymous callers and other organizations", async () => {
    const acme = await createOwner("acme");
    const globex = await createOwner("globex");
    await createCollection(acme.organization.id, { isPublic: false, publicId: "private-1" });

    await Promise.all(
      [{ db, session: null }, globex.context].map(async (context) => {
        await assert.rejects(
          clientFor(context).interaction.query({ publicId: "private-1", query: "hi" }),
          { code: "FORBIDDEN" },
        );
      }),
    );
  });

  test("lets a member of the owning organization through to the search", async (t) => {
    const acme = await createOwner("acme");
    await createCollection(acme.organization.id, { isPublic: false, publicId: "private-1" });
    t.mock.method(console, "error", () => {});

    await assert.rejects(
      clientFor(acme.context).interaction.query({ publicId: "private-1", query: BLANK_QUERY }),
      { code: "INTERNAL_SERVER_ERROR", message: "Failed to generate embedding for query" },
    );
  });

  test("lets anyone through to the search of a public collection", async (t) => {
    const acme = await createOwner("acme");
    await createCollection(acme.organization.id, { isPublic: true, publicId: "public-1" });
    t.mock.method(console, "error", () => {});

    await assert.rejects(
      clientFor({ db, session: null }).interaction.query({
        publicId: "public-1",
        query: BLANK_QUERY,
      }),
      { code: "INTERNAL_SERVER_ERROR", message: "Failed to generate embedding for query" },
    );
  });

  test("shares 600 queries a minute across an organization's collections, and no other's", async (t) => {
    const acme = await createOwner("acme");
    const globex = await createOwner("globex");
    await createCollection(acme.organization.id, { isPublic: true, publicId: "acme-1" });
    await createCollection(acme.organization.id, { isPublic: true, publicId: "acme-2" });
    await createCollection(globex.organization.id, { isPublic: true, publicId: "globex-1" });
    t.mock.method(console, "error", () => {});

    const { interaction } = clientFor({ db, session: null });

    const query = async (publicId: string) =>
      await interaction.query({ publicId, query: BLANK_QUERY });

    await db.insert(rateLimit).values({
      count: 599,
      id: "acme",
      key: `interaction.query:${acme.organization.id}`,
      lastRequest: Date.now(),
    });

    await assert.rejects(query("acme-1"), { code: "INTERNAL_SERVER_ERROR" });
    await assert.rejects(query("acme-2"), { code: "TOO_MANY_REQUESTS" });
    await assert.rejects(query("globex-1"), { code: "INTERNAL_SERVER_ERROR" });
  });

  test("never counts a caller it refuses against the organization's limit", async () => {
    const acme = await createOwner("acme");
    await createCollection(acme.organization.id, { isPublic: false, publicId: "private-1" });

    await assert.rejects(
      clientFor({ db, session: null }).interaction.query({ publicId: "private-1", query: "hi" }),
      { code: "FORBIDDEN" },
    );
    assert.deepEqual(await db.select().from(rateLimit), []);
  });
});
