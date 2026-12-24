import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { sql } from "@repo/db";

import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { createSignedInContext } from "../test-support/organization.test-utils.ts";
import { signInWithCode } from "./sign-in-code.ts";

const organizationsOf = async (token: string | null) => {
  const session = await db.query.session.findFirst({ where: { token: token ?? "" } });
  assert.ok(session);
  const membership = await db.query.member.findFirst({ where: { userId: session.userId } });
  assert.ok(membership);

  return { active: session.activeOrganizationId, personal: membership.organizationId };
};

describe("active organization", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("is the personal organization on the sign-up session", async () => {
    const { token } = await signInWithCode("ada@example.com", "Ada");
    const { active, personal } = await organizationsOf(token);
    assert.equal(active, personal);
  });

  test("is the personal organization on a sign-in session", async () => {
    await signInWithCode("ada@example.com", "Ada");
    const { token } = await signInWithCode("ada@example.com", "Ada");
    const { active, personal } = await organizationsOf(token);
    assert.equal(active, personal);
  });

  test("is a new personal organization when the sign-up that made the user never finished", async () => {
    const stranded = await createSignedInContext("grace@example.com");
    const { token } = await signInWithCode("grace@example.com", "Grace");
    const { active, personal } = await organizationsOf(token);
    assert.equal(active, personal);

    const memberships = await db.query.member.findMany({
      where: { userId: stranded.session.user.id },
    });

    assert.deepEqual(
      memberships.map((membership) => membership.role),
      ["owner"],
    );
  });

  test("lets a sign-up whose organization could not be created finish on the next sign-in", async () => {
    await db.run(sql`
      create trigger reject_organization before insert on organization
      begin select raise(abort, 'organizations rejected'); end
    `);

    try {
      await assert.rejects(signInWithCode("grace@example.com", "Grace"));
    } finally {
      await db.run(sql`drop trigger reject_organization`);
    }

    assert.deepEqual(await db.query.session.findMany(), []);
    const { token } = await signInWithCode("grace@example.com", "Grace");
    const { active, personal } = await organizationsOf(token);
    assert.equal(active, personal);
  });
});
