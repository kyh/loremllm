import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createRouterClient } from "@orpc/server";
import { db } from "@repo/db/drizzle-client";

import { createApiKey } from "../api-key/api-key-store.ts";
import { auth } from "../auth/auth.ts";
import { mintSignInCode } from "../auth/sign-in-code.ts";
import { createORPCContext } from "../orpc.ts";
import { appRouter } from "../root-router.ts";
import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import {
  addMember,
  createOrganization,
  createSignedInContext,
} from "../test-support/organization.test-utils.ts";

const signIn = async (email: string) => {
  const otp = await mintSignInCode(email);

  const { headers: answered } = await auth.api.signInEmailOTP({
    body: { email, name: email, otp },
    returnHeaders: true,
  });

  const cookie = answered
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");

  const headers = new Headers({ cookie });

  return {
    api: async () =>
      createRouterClient(appRouter, { context: await createORPCContext({ headers }) }),
    headers,
  };
};

type Person = Awaited<ReturnType<typeof signIn>>;

const projectsOf = async (person: Person) => {
  const api = await person.api();

  return await api.organization.list();
};

const currentOf = async (person: Person) => {
  const api = await person.api();

  return await api.organization.current();
};

const createProject = async ({ headers }: Person, slug: string) =>
  await auth.api.createOrganization({ body: { name: slug, slug }, headers });

const invite = async (
  { headers }: Person,
  email: string,
  role: "admin" | "editor" | "member" | "owner" | "viewer" = "editor",
) => await auth.api.createInvitation({ body: { email, role }, headers });

const joinProject = async (owner: Person, email: string, role: "admin" | "editor" | "viewer") => {
  const { id } = await invite(owner, email, role);
  const person = await signIn(email);
  await auth.api.acceptInvitation({ body: { invitationId: id }, headers: person.headers });

  return person;
};

const memberIdOf = async (owner: Person, email: string) => {
  const api = await owner.api();
  const { members } = await api.organization.members();
  const found = members.find(({ user }) => user.email === email);
  assert.ok(found);

  return found.id;
};

describe("projects", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("an invitation reaches the person it names, and joining makes the project theirs too", async () => {
    const owner = await signIn("ada@example.com");
    await createProject(owner, "acme");
    const { id } = await invite(owner, "Grace@example.com", "viewer");

    const grace = await signIn("grace@example.com");
    const before = await projectsOf(grace);

    assert.deepEqual(before.invitations, [
      { id, invitedBy: "ada@example.com", project: "acme", role: "viewer" },
    ]);

    const stranger = await signIn("eve@example.com");
    const other = await projectsOf(stranger);

    assert.deepEqual(other.invitations, []);
    await assert.rejects(
      auth.api.acceptInvitation({ body: { invitationId: id }, headers: stranger.headers }),
    );

    await auth.api.acceptInvitation({ body: { invitationId: id }, headers: grace.headers });

    const { permissions, role, slug } = await currentOf(grace);
    assert.deepEqual(
      { permissions, role, slug },
      {
        permissions: ["mocks:call", "mocks:read", "requests:read"],
        role: "viewer",
        slug: "acme",
      },
    );
  });

  test("a viewer reads and changes nothing, and an editor changes mocks but not people", async () => {
    const owner = await signIn("ada@example.com");
    await createProject(owner, "acme");
    await invite(owner, "pending@example.com");
    const viewer = await joinProject(owner, "viewer@example.com", "viewer");
    const editor = await joinProject(owner, "editor@example.com", "editor");
    const viewing = await viewer.api();
    const editing = await editor.api();

    assert.deepEqual(await viewing.collection.list(), []);
    await assert.rejects(viewing.collection.create({ name: "Bot" }), { code: "FORBIDDEN" });
    await assert.rejects(
      viewing.interaction.create({
        collectionId: "00000000-0000-4000-8000-000000000000",
        input: "Hi",
        output: "Hello",
      }),
      { code: "FORBIDDEN" },
    );
    await editing.collection.create({ name: "Bot" });
    await assert.rejects(editing.apiKey.list(), { code: "FORBIDDEN" });

    const [seenByEditor, seenByOwner] = await Promise.all([
      editing.organization.members(),
      owner.api().then(async (api) => await api.organization.members()),
    ]);

    assert.equal(seenByEditor.members.length, 3);
    assert.deepEqual(seenByEditor.invitations, []);
    assert.deepEqual(
      seenByOwner.invitations.map(({ email }) => email),
      ["pending@example.com"],
    );
    await assert.rejects(invite(editor, "friend@example.com"));
  });

  test("an admin can't make an owner, or touch one", async () => {
    const owner = await signIn("ada@example.com");
    const { id } = await createProject(owner, "acme");
    const admin = await joinProject(owner, "admin@example.com", "admin");
    const ownerId = await memberIdOf(owner, "ada@example.com");
    const adminId = await memberIdOf(owner, "admin@example.com");
    const { headers } = admin;

    await assert.rejects(invite(admin, "friend@example.com", "owner"));
    await assert.rejects(
      auth.api.updateMemberRole({ body: { memberId: adminId, role: "owner" }, headers }),
    );
    await assert.rejects(
      auth.api.updateMemberRole({ body: { memberId: ownerId, role: "viewer" }, headers }),
    );
    await assert.rejects(auth.api.removeMember({ body: { memberIdOrEmail: ownerId }, headers }));
    await assert.rejects(auth.api.deleteOrganization({ body: { organizationId: id }, headers }));
  });

  test("a changed role or a removal ends a member's command line logins", async () => {
    const owner = await signIn("ada@example.com");
    const { id } = await createProject(owner, "acme");
    const grace = await joinProject(owner, "grace@example.com", "admin");
    const api = await grace.api();
    const memberId = await memberIdOf(owner, "grace@example.com");
    const { headers } = owner;
    const user = await db.query.user.findFirst({ where: { email: "grace@example.com" } });
    assert.ok(user);

    const logIn = async () =>
      await createApiKey(db, {
        name: "laptop",
        organizationId: id,
        scopes: ["mocks:write"],
        userId: user.id,
      });

    await api.apiKey.create({ name: "CI", scopes: ["mocks:call"] });
    await logIn();
    await auth.api.updateMemberRole({ body: { memberId, role: "viewer" }, headers });

    const afterDemotion = await db.query.apiKey.findMany();
    await logIn();
    await auth.api.removeMember({ body: { memberIdOrEmail: memberId }, headers });
    const afterRemoval = await db.query.apiKey.findMany();

    assert.deepEqual(
      [afterDemotion, afterRemoval].map((keys) => keys.map(({ name }) => name)),
      [["CI"], ["CI"]],
    );
  });

  test("a removed member lands in their own project at once", async () => {
    const owner = await signIn("ada@example.com");
    await createProject(owner, "acme");
    const grace = await joinProject(owner, "grace@example.com", "editor");

    await auth.api.removeMember({
      body: { memberIdOrEmail: "grace@example.com" },
      headers: owner.headers,
    });

    const { role, slug } = await currentOf(grace);
    assert.equal(role, "owner");
    assert.notEqual(slug, "acme");
  });

  test("someone who leaves their only project gets a new one", async () => {
    const acme = await createOrganization("acme");
    const seat = await createSignedInContext("grace@example.com", acme.id);
    await addMember(seat, acme.id, "editor");
    const grace = await signIn("grace@example.com");

    await auth.api.leaveOrganization({
      body: { organizationId: acme.id },
      headers: grace.headers,
    });

    const { role, slug } = await currentOf(grace);
    assert.equal(role, "owner");
    assert.notEqual(slug, "acme");
  });

  test("deleting a project takes its mocks and keys, once nobody else is in it", async () => {
    const owner = await signIn("ada@example.com");
    const { id } = await createProject(owner, "acme");
    const api = await owner.api();
    await api.collection.create({ name: "Bot" });
    await api.apiKey.create({ name: "CI", scopes: ["mocks:call"] });
    await api.mock.create({
      definition: {
        scenarios: [{ reply: { text: "Hi", type: "text" } }],
        slug: "support-bot",
      },
    });
    await joinProject(owner, "grace@example.com", "viewer");
    const { headers } = owner;
    const deletion = { body: { organizationId: id }, headers };

    await assert.rejects(auth.api.deleteOrganization(deletion), /Remove the other members/u);
    await auth.api.removeMember({ body: { memberIdOrEmail: "grace@example.com" }, headers });
    await auth.api.deleteOrganization(deletion);

    assert.deepEqual(
      await Promise.all([
        db.query.apiKey.findMany(),
        db.query.mock.findMany(),
        db.query.mockVersion.findMany(),
        db.query.mockCollection.findMany(),
      ]),
      [[], [], [], []],
    );

    const { slug } = await currentOf(owner);
    assert.notEqual(slug, "acme");
  });

  test("a slug holds only what an address can, and a role is one of the four", async () => {
    const owner = await signIn("ada@example.com");

    await Promise.all(
      ["a/b", "../x", "Acme", "a--b", "-a", "a".repeat(61)].map(async (slug) => {
        await assert.rejects(createProject(owner, slug), slug);
      }),
    );

    await createProject(owner, "acme");
    await assert.rejects(
      auth.api.updateOrganization({ body: { data: { slug: "a/b" } }, headers: owner.headers }),
    );
    await assert.rejects(invite(owner, "grace@example.com", "member"), /Pick a role/u);
  });

  test("a project sends 30 invitations a day, canceled ones included", async () => {
    const owner = await signIn("ada@example.com");
    await createProject(owner, "acme");
    const { headers } = owner;

    const sent = await Promise.all(
      Array.from({ length: 30 }, async (_, index) => await invite(owner, `p${index}@example.com`)),
    );

    await Promise.all(
      sent.map(
        async ({ id }) => await auth.api.cancelInvitation({ body: { invitationId: id }, headers }),
      ),
    );
    await assert.rejects(invite(owner, "one-more@example.com"), /30 invitations a day/u);
  });
});
