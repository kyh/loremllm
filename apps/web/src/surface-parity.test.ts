import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import type { SurfaceExceptions } from "@repo/contract/surface-parity";
import { callsIn, parityProblems } from "@repo/contract/surface-parity";

const SIGNING_IN = "How a person signs in to the site. The public endpoints have no accounts.";
const NO_PAGE_YET = "No page shows an organization or its members yet.";
const NO_WAITLIST = "Sign-up is open, so nothing has a waitlist form.";

const DASHBOARD_ONLY =
  "Collections are edited in the dashboard: there are no API keys to edit them with.";

const PAGES: SurfaceExceptions = {
  extras: {
    "authClient.emailOtp.sendVerificationOtp": SIGNING_IN,
    "authClient.signIn.emailOtp": SIGNING_IN,
    "authClient.signOut": SIGNING_IN,
  },
  gaps: {
    "interaction.query": "The dashboard's test chat asks /api/chat, like any other client.",
    "organization.get": NO_PAGE_YET,
    "waitlist.join": NO_WAITLIST,
  },
};

const PUBLIC_ENDPOINT: SurfaceExceptions = {
  extras: {},
  gaps: {
    "collection.byId": DASHBOARD_ONLY,
    "collection.create": DASHBOARD_ONLY,
    "collection.delete": DASHBOARD_ONLY,
    "collection.list": DASHBOARD_ONLY,
    "collection.update": DASHBOARD_ONLY,
    "interaction.create": DASHBOARD_ONLY,
    "interaction.delete": DASHBOARD_ONLY,
    "interaction.update": DASHBOARD_ONLY,
    "organization.get": NO_PAGE_YET,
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
