import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import type { SurfaceExceptions } from "@repo/contract/surface-parity";
import { callsIn, parityProblems } from "@repo/contract/surface-parity";

const SIGNING_IN = "How a person signs in to the site. The public endpoints have no accounts.";
const NO_WAITLIST = "Sign-up is open, so nothing has a waitlist form.";

const DASHBOARD_ONLY =
  "Collections are edited in the dashboard: a project key covers mocks and nothing else.";

const REST_ONLY = "Mocks and keys are managed at /api/v1. This endpoint answers from collections.";
const NOT_A_MOCK = "The REST API manages mocks. Collections have the dashboard and /api/chat.";

const MEMBERS =
  "better-auth serves what changes a project or its members, so the contract only reads them.";

const PEOPLE_ONLY = "A key belongs to one project and to no person, so it sees no members.";

const PAGES: SurfaceExceptions = {
  extras: {
    "authClient.organization.acceptInvitation": MEMBERS,
    "authClient.organization.cancelInvitation": MEMBERS,
    "authClient.organization.create": MEMBERS,
    "authClient.organization.delete": MEMBERS,
    "authClient.organization.inviteMember": MEMBERS,
    "authClient.organization.leave": MEMBERS,
    "authClient.organization.rejectInvitation": MEMBERS,
    "authClient.organization.removeMember": MEMBERS,
    "authClient.organization.setActive": MEMBERS,
    "authClient.organization.updateMemberRole": MEMBERS,
    "authClient.emailOtp.sendVerificationOtp": SIGNING_IN,
    "authClient.signIn.emailOtp": SIGNING_IN,
    "authClient.signOut": SIGNING_IN,
  },
  gaps: {
    "apiKey.claimLogin": "Only the command line that asked for a login can take its key.",
    "interaction.query": "The dashboard's test chat asks /api/chat, like any other client.",
    "waitlist.join": NO_WAITLIST,
  },
};

const HOSTED_MOCKS = [
  "apiKey.approveLogin",
  "apiKey.claimLogin",
  "apiKey.create",
  "apiKey.list",
  "apiKey.revoke",
  "mock.byId",
  "mock.create",
  "mock.delete",
  "mock.list",
  "mock.replace",
  "mock.request",
  "mock.requests",
  "mock.resetConversations",
  "mock.restore",
  "mock.test",
  "mock.update",
  "mock.versions",
];

const REST_API: SurfaceExceptions = {
  extras: {},
  gaps: {
    "apiKey.approveLogin": "A person approves a login, signed in to the dashboard.",
    "collection.byId": NOT_A_MOCK,
    "collection.create": NOT_A_MOCK,
    "collection.delete": NOT_A_MOCK,
    "collection.list": NOT_A_MOCK,
    "collection.update": NOT_A_MOCK,
    "interaction.create": NOT_A_MOCK,
    "interaction.delete": NOT_A_MOCK,
    "interaction.query": NOT_A_MOCK,
    "interaction.update": NOT_A_MOCK,
    "mock.test": "It answers for a draft in the editor. With a key, send the mock a real request.",
    "organization.current": PEOPLE_ONLY,
    "organization.list": PEOPLE_ONLY,
    "organization.members": PEOPLE_ONLY,
    "waitlist.join": NO_WAITLIST,
  },
};

const PUBLIC_ENDPOINT: SurfaceExceptions = {
  extras: {},
  gaps: {
    ...Object.fromEntries(HOSTED_MOCKS.map((name) => [name, REST_ONLY])),
    "collection.byId": DASHBOARD_ONLY,
    "collection.create": DASHBOARD_ONLY,
    "collection.delete": DASHBOARD_ONLY,
    "collection.list": DASHBOARD_ONLY,
    "collection.update": DASHBOARD_ONLY,
    "interaction.create": DASHBOARD_ONLY,
    "interaction.delete": DASHBOARD_ONLY,
    "interaction.update": DASHBOARD_ONLY,
    "organization.current": PEOPLE_ONLY,
    "organization.list": PEOPLE_ONLY,
    "organization.members": PEOPLE_ONLY,
    "waitlist.join": NO_WAITLIST,
  },
};

const sourceIn = async (...folder: string[]) => {
  const root = path.join(import.meta.dirname, ...folder);
  const files = await readdir(root, { recursive: true });

  const sources = await Promise.all(
    files.flatMap((file) =>
      /(?<!\.test)\.tsx?$/u.test(file) ? [readFile(path.join(root, file), "utf-8")] : [],
    ),
  );

  return sources.join("\n");
};

const matcher = await readFile(path.join(import.meta.dirname, "lib/best-match.ts"), "utf-8");

const endpointCalls = async (endpoint: string) => {
  const source = await sourceIn("app/api", endpoint);

  return callsIn(source.includes("findBestMatch(") ? `${source}\n${matcher}` : source);
};

test("the site's pages do what the contract does, or say why not", async () => {
  const pages = await Promise.all([
    sourceIn("app/(app)"),
    sourceIn("app/(auth)"),
    sourceIn("app/(marketing)"),
    sourceIn("components"),
  ]);

  assert.deepEqual(parityProblems(PAGES, pages.flatMap(callsIn)), []);
});

for (const endpoint of ["chat", "eve"]) {
  test(`/api/${endpoint} does what the contract does, or says why not`, async () => {
    assert.deepEqual(parityProblems(PUBLIC_ENDPOINT, await endpointCalls(endpoint)), []);
  });
}

test("the REST API does what the contract does, or says why not", async () => {
  assert.deepEqual(parityProblems(REST_API, callsIn(await sourceIn("app/api/v1"))), []);
});
