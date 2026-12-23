import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createOrganization } from "../test-support/organization.test-utils.ts";
import { auth } from "./auth.ts";
import { mintSignInCode } from "./sign-in-code.ts";
import { isSlugCollision } from "./utils.ts";

const SIGN_UPS = 6;

describe("personal organization on sign-up", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("same-named people signing up at once each get their own personal organization", async () => {
    const emails = Array.from({ length: SIGN_UPS }, (_, index) => `ada${index}@example.com`);

    const codes = await Promise.all(emails.map(mintSignInCode));

    const settled = await Promise.allSettled(
      emails.map(
        async (email, index) =>
          await auth.api.signInEmailOTP({ body: { email, name: "Ada", otp: codes[index] ?? "" } }),
      ),
    );

    const members = await db.query.member.findMany();
    const organizations = await db.query.organization.findMany();

    assert.deepEqual(
      settled.map((outcome) => outcome.status),
      emails.map(() => "fulfilled"),
    );
    assert.equal(new Set(members.map((member) => member.userId)).size, SIGN_UPS);
    assert.equal(new Set(organizations.map((organization) => organization.slug)).size, SIGN_UPS);
    assert.deepEqual(
      members.map((member) => member.organizationId).toSorted(),
      organizations.map((organization) => organization.id).toSorted(),
    );
  });

  test("tells a slug someone else saved first from any other failure", async () => {
    await createOrganization("ada");

    await assert.rejects(createOrganization("ada"), isSlugCollision);
    assert.equal(isSlugCollision(new Error("database is locked")), false);
  });
});
