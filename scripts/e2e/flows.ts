import { spawn } from "node:child_process";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import type { Page } from "playwright-core";
import { z } from "zod";

import { mintSignInCode, SEEDED_EMAIL } from "../app-session.ts";
import { inheritedEnv } from "../env.ts";
import { LOREMLLM_CLI } from "../loremllm-cli.ts";

interface FlowContext {
  readonly page: Page;
  readonly baseUrl: string;
  readonly stamp: string;
}

/** One feature an agent can reach directly, and the words on screen that show it worked. */
export interface Flow {
  readonly summary: string;
  readonly route: string;
  readonly files: readonly string[];
  readonly signsInItself: boolean;
  readonly run: (context: FlowContext) => Promise<readonly string[]>;
}

const SEEN_WITHIN_MS = 15_000;

const see = async (page: Page, text: string) => {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: SEEN_WITHIN_MS });

  return text;
};

const CONTROLS_HYDRATED = `(() => {
  const controls = [...document.querySelectorAll("button, input")];

  return controls.length > 0 && controls.every((control) =>
    Object.keys(control).some((key) => key.startsWith("__reactProps$")));
})()`;

const openHydrated = async (page: Page, url: string) => {
  await page.goto(url);
  await page.waitForFunction(CONTROLS_HYDRATED, undefined, { timeout: SEEN_WITHIN_MS });
};

const DASHBOARD = "apps/web/src/app/(app)/dashboard/_components";

const AUTH_FORM = "apps/web/src/app/(auth)/_components/auth-form.tsx";

const CODE_INPUT = "input[autocomplete='one-time-code']";

const enterCode = async (page: Page, email: string) => {
  const sent = await see(page, "We sent a");
  await page.locator(CODE_INPUT).fill(mintSignInCode(email));
  await page.waitForURL(/\/dashboard/u, { timeout: SEEN_WITHIN_MS });

  return sent;
};

const signInThroughForm = async (page: Page, email: string) => {
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();

  return await enterCode(page, email);
};

const switchProjectInAnotherTab = async (page: Page, baseUrl: string, project: string) => {
  const headers = { origin: baseUrl };
  const list = await page.request.get(`${baseUrl}/api/auth/organization/list`, { headers });
  const projects = z.array(z.object({ id: z.string(), slug: z.string() })).parse(await list.json());
  const organizationId = projects.find(({ slug }) => slug !== project)?.id;

  const switched = await page.request.post(`${baseUrl}/api/auth/organization/set-active`, {
    data: { organizationId },
    headers,
  });

  if (organizationId === undefined || !switched.ok()) {
    throw new Error(`could not switch away from ${project}: HTTP ${switched.status()}`);
  }
};

const enterCodeWithinRateLimit = async (page: Page, code: string) => {
  const [response] = await Promise.all([
    page.waitForResponse("**/api/auth/sign-in/email-otp"),
    page.locator(CODE_INPUT).fill(code),
  ]);

  if (response.status() === 429) {
    await sleep(Number(response.headers()["x-retry-after"] ?? "60") * 1000);
    await page.locator(`${CODE_INPUT}[value='']`).waitFor({ timeout: SEEN_WITHIN_MS });
    await enterCodeWithinRateLimit(page, code);
  }
};

const collectionInSidebar = (page: Page, name: string) =>
  page.getByRole("navigation").getByRole("button", { name });

const openedCollection = (page: Page, name: string) =>
  page.locator("[data-slot='card-title']").filter({ hasText: name });

const createCollection = async (page: Page, baseUrl: string, name: string) => {
  await openHydrated(page, `${baseUrl}/dashboard/collections`);
  await page.getByRole("button", { exact: true, name: "New" }).click();
  const dialog = page.getByRole("dialog");

  await dialog.getByRole("textbox", { name: "Collection name" }).fill(name);
  await dialog.getByRole("button", { name: "Create collection" }).click();
  const created = await see(page, "Collection created");

  await dialog.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });
  await openedCollection(page, name).waitFor({ timeout: SEEN_WITHIN_MS });

  return created;
};

const MOCK_PAGE = "apps/web/src/app/(app)/dashboard/mocks/[mock]/_components";

const createMock = async (
  page: Page,
  baseUrl: string,
  template: string,
  slug: string,
  recording?: string,
) => {
  await openHydrated(page, `${baseUrl}/dashboard`);
  const newMock = page.getByRole("button", { name: "New mock" });

  await newMock.or(page.getByText("Create your first mock")).waitFor({ timeout: SEEN_WITHIN_MS });

  if (await newMock.isVisible()) {
    await newMock.click();
  }

  await page.getByText(template, { exact: true }).click();

  if (recording !== undefined) {
    await page.getByLabel("Recordings", { exact: true }).setInputFiles({
      buffer: Buffer.from(recording),
      mimeType: "application/json",
      name: "refund.json",
    });
  }

  await page.getByRole("textbox", { name: "Name" }).fill(slug);
  await page.getByRole("button", { name: "Create mock" }).click();
  await page.waitForURL(`**/dashboard/mocks/${slug}`, { timeout: SEEN_WITHIN_MS });
  await page.getByRole("tab", { name: "Scenarios" }).waitFor({ timeout: SEEN_WITHIN_MS });
};

const RECORDING = JSON.stringify({
  exchanges: [
    {
      request: {
        body: { messages: [{ content: "Refund order A-1042", role: "user" }], model: "gpt-5" },
        method: "POST",
        path: "/v1/chat/completions",
      },
      response: {
        atMs: 5,
        content: {
          type: "json",
          value: {
            choices: [
              {
                finish_reason: "stop",
                index: 0,
                message: { content: "On its way back.", role: "assistant" },
              },
            ],
            id: "chatcmpl-1",
          },
        },
        headers: { "content-type": "application/json" },
        status: 200,
      },
    },
  ],
  version: 1,
});

const askMock = async (baseUrl: string, address: string, prompt: string) => {
  const response = await fetch(`${baseUrl}${new URL(address).pathname}/v1/chat/completions`, {
    body: JSON.stringify({ messages: [{ content: prompt, role: "user" }], model: "gpt-5" }),
    headers: { "content-type": "application/json", "loremllm-latency": "none" },
    method: "POST",
  });

  return `HTTP ${response.status} ${await response.text()}`;
};

const MCP_SERVER = JSON.stringify(
  {
    tools: {
      lookupOrder: {
        description: "Find an order by id",
        scenarios: [
          {
            name: "found",
            reply: { type: "json", value: { id: "{{input.id}}", status: "delivered" } },
            when: { input: { id: { regex: "^A-" } } },
          },
          { name: "missing", reply: { text: "Order not found", type: "tool-error" } },
        ],
      },
    },
  },
  null,
  2,
);

const callTool = async (
  baseUrl: string,
  address: string,
  name: string,
  input: Record<string, string>,
) => {
  const response = await fetch(`${baseUrl}${new URL(address).pathname}/mcp`, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: input, name },
    }),
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    method: "POST",
  });

  return `HTTP ${response.status} ${await response.text()}`;
};

/** Every flow `pnpm e2e` can drive, by name. `pnpm e2e --list` prints this map. */
export const FLOWS = {
  "collection-create": {
    files: [`${DASHBOARD}/mock-dashboard.tsx`, `${DASHBOARD}/endpoint-card.tsx`],
    route: "/dashboard/collections",
    run: async ({ baseUrl, page, stamp }) => {
      const name = `E2E ${stamp}`;
      const created = await createCollection(page, baseUrl, name);

      return [
        created,
        name,
        await see(page, "This collection is private"),
        await see(page, "No interactions yet"),
      ];
    },
    signsInItself: false,
    summary: "Create a collection and land on its private, empty endpoint",
  },
  "collection-delete": {
    files: [`${DASHBOARD}/collection-settings.tsx`, `${DASHBOARD}/collection-cache.ts`],
    route: "/dashboard/collections",
    run: async ({ baseUrl, page, stamp }) => {
      const name = `Doomed ${stamp}`;

      await createCollection(page, baseUrl, name);
      await page.getByRole("button", { exact: true, name: "Delete" }).click();
      const asked = await see(page, `Delete "${name}"?`);
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      const deleted = await see(page, "Collection deleted");

      await collectionInSidebar(page, name).waitFor({ state: "detached", timeout: SEEN_WITHIN_MS });

      return [asked, deleted];
    },
    signsInItself: false,
    summary: "Delete a collection after confirming, and see it leave the sidebar",
  },
  "collection-publish": {
    files: [`${DASHBOARD}/collection-settings.tsx`, `${DASHBOARD}/collection-draft.ts`],
    route: "/dashboard/collections",
    run: async ({ baseUrl, page, stamp }) => {
      const renamed = `Published ${stamp}`;

      await createCollection(page, baseUrl, `Draft ${stamp}`);
      await page.getByRole("textbox", { name: "Collection name" }).fill(renamed);
      await page.getByRole("button", { name: "Update collection" }).click();
      const updated = await see(page, "Collection updated");
      await page.getByRole("button", { name: "Make public" }).click();
      const published = await see(page, "Collection is now public");

      await page.reload();
      await page.waitForFunction(CONTROLS_HYDRATED, undefined, { timeout: SEEN_WITHIN_MS });
      await collectionInSidebar(page, renamed).click();
      await openedCollection(page, renamed).waitFor({ timeout: SEEN_WITHIN_MS });

      return [updated, published, renamed, await see(page, "Publicly accessible")];
    },
    signsInItself: false,
    summary: "Rename a collection and make its endpoint public, and find both after a reload",
  },
  "docs-search": {
    files: ["apps/web/src/app/api/search/route.ts", "apps/web/src/app/(docs)/docs/layout.tsx"],
    route: "/docs",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/docs`);
      await page.getByRole("button", { name: "Search" }).first().click();
      const dialog = page.getByRole("dialog");

      await dialog.getByRole("combobox", { name: "Search" }).fill("similarity");
      await dialog.getByRole("option", { name: "Docs Collections Matching" }).click();
      await page.waitForURL("**/docs/collections/matching", { timeout: SEEN_WITHIN_MS });

      return [
        await see(page, "How a question finds its answer, and what happens when nothing is close."),
      ];
    },
    signsInItself: true,
    summary: "Search the docs and open the page it finds, signed out",
  },
  register: {
    files: [
      "apps/web/src/app/(auth)/auth/register/page.tsx",
      AUTH_FORM,
      "packages/service/src/auth/auth.ts",
    ],
    route: "/auth/register",
    run: async ({ baseUrl, page, stamp }) => {
      await openHydrated(page, `${baseUrl}/auth/register`);
      const sent = await signInThroughForm(page, `newcomer-${stamp}@example.com`);

      return [sent, await see(page, "Create your first collection")];
    },
    signsInItself: true,
    summary: "Sign up a new address with a code and land in its own empty workspace",
  },
  "team-invite": {
    files: [
      "apps/web/src/app/(app)/_components/project-switcher.tsx",
      "apps/web/src/app/(app)/_components/invitations.tsx",
      "apps/web/src/app/(app)/dashboard/settings/_components/members.tsx",
    ],
    route: "/dashboard/settings",
    run: async ({ baseUrl, page, stamp }) => {
      const project = `team-${stamp}`;
      const guest = `guest-${stamp}@loremllm.local`;

      await openHydrated(page, `${baseUrl}/auth/login`);
      await signInThroughForm(page, `owner-${stamp}@loremllm.local`);
      await page.getByRole("button", { name: /^Project:/u }).click();
      await page.getByRole("menuitem", { name: "New project" }).click();
      await page.getByRole("textbox", { name: "Name" }).fill(project);
      await page.getByRole("button", { name: "Create project" }).click();
      await page
        .getByRole("button", { name: `Project: ${project}` })
        .waitFor({ timeout: SEEN_WITHIN_MS });
      await openHydrated(page, `${baseUrl}/dashboard/settings`);
      await page.getByRole("button", { name: "Invite" }).waitFor({ timeout: SEEN_WITHIN_MS });
      await switchProjectInAnotherTab(page, baseUrl, project);
      await page.getByRole("button", { name: "Invite" }).click();
      await page.getByRole("textbox", { name: "Email" }).fill(guest);
      await page.getByRole("combobox", { name: "Role" }).click();
      await page.getByRole("option", { name: "Viewer" }).click();
      await page.getByRole("button", { name: "Send invitation" }).click();
      const invited = await see(page, `Invited ${guest}`);

      await page.getByRole("button", { name: "Sign out" }).click();
      await page.waitForURL("**/auth/login", { timeout: SEEN_WITHIN_MS });
      await page.waitForFunction(CONTROLS_HYDRATED, undefined, { timeout: SEEN_WITHIN_MS });
      await signInThroughForm(page, guest);
      const received = await see(page, "invited you to");
      await page.getByRole("button", { name: "Join" }).click();
      await page
        .getByRole("button", { name: `Project: ${project}` })
        .waitFor({ timeout: SEEN_WITHIN_MS });

      return [invited, received, await see(page, "An editor of this project can add one")];
    },
    signsInItself: true,
    summary:
      "Create a project, invite a viewer with another project open elsewhere, and join it as them",
  },
  "cli-login": {
    files: [
      "apps/web/src/app/(app)/dashboard/cli/_components/approve-login.tsx",
      "packages/loremllm/src/cli/login.ts",
    ],
    route: "/dashboard/cli",
    run: async ({ baseUrl, page, stamp }) => {
      await using home = await mkdtempDisposable(path.join(tmpdir(), "loremllm-login-"));

      const terminal = spawn(
        process.execPath,
        [LOREMLLM_CLI, "login", "--no-browser", "--name", `e2e-${stamp}`],
        {
          cwd: home.path,
          env: { ...inheritedEnv(), LOREMLLM_API_URL: baseUrl, XDG_CONFIG_HOME: home.path },
          stdio: ["ignore", "pipe", "inherit"],
          timeout: 60_000,
        },
      );

      const output = createInterface({ input: terminal.stdout });
      const lines = output[Symbol.asyncIterator]();

      const lineWith = async (pattern: RegExp): Promise<string> => {
        const { done, value } = await lines.next();

        if (done === true) {
          throw new Error(`loremllm login ended without printing ${pattern.source}`);
        }

        return pattern.exec(value)?.[0] ?? (await lineWith(pattern));
      };

      const url = await lineWith(/http\S+/u);
      const code = await lineWith(/[0-9A-F]{4}-[0-9A-F]{4}/u);
      await openHydrated(page, url);
      const shown = await see(page, code);
      await page.getByRole("button", { name: "Approve" }).click();
      const approved = await see(page, "You’re logged in");

      return [shown, approved, await lineWith(/^Logged in to \S+/u)];
    },
    signsInItself: false,
    summary: "Run loremllm login, and approve it in the browser",
  },
  "key-create": {
    files: ["apps/web/src/app/(app)/dashboard/settings/_components/api-keys.tsx"],
    route: "/dashboard/settings",
    run: async ({ baseUrl, page, stamp }) => {
      const name = `CI ${stamp}`;

      await openHydrated(page, `${baseUrl}/dashboard/settings`);
      await page.getByRole("button", { name: "New key" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox", { name: "Name" }).fill(name);
      await dialog.getByRole("button", { name: "Create key" }).click();
      const shown = await see(page, "This is the only time it’s shown");
      await dialog
        .getByText("lm_live_")
        .filter({ visible: true })
        .waitFor({ timeout: SEEN_WITHIN_MS });
      await dialog.getByRole("button", { name: "Done" }).click();
      const row = page.getByRole("listitem").filter({ hasText: name });
      await row.getByRole("button", { name: "Revoke" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
      const revoked = await see(page, "Key revoked");
      await row.waitFor({ state: "detached", timeout: SEEN_WITHIN_MS });

      return [shown, revoked];
    },
    signsInItself: false,
    summary: "Create a project key, see it once, then revoke it",
  },
  "mock-from-recordings": {
    files: ["apps/web/src/app/(app)/dashboard/mocks/_components/new-mock-form.tsx"],
    route: "/dashboard",
    run: async ({ baseUrl, page, stamp }) => {
      await createMock(page, baseUrl, "From recordings", `recorded-${stamp}`, RECORDING);
      await page.getByRole("textbox", { name: "Test the draft" }).fill("Refund order A-1042");
      await page.getByRole("button", { exact: true, name: "Test" }).click();

      return [await see(page, "Refund order A-1042 answered"), await see(page, "On its way back.")];
    },
    signsInItself: false,
    summary: "Start a mock from a recording file, and get its reply",
  },
  "mock-edit": {
    files: [
      `${MOCK_PAGE}/scenario-editor.tsx`,
      `${MOCK_PAGE}/scenario-form.tsx`,
      `${MOCK_PAGE}/test-panel.tsx`,
    ],
    route: "/dashboard/mocks/[mock]",
    run: async ({ baseUrl, page, stamp }) => {
      await createMock(page, baseUrl, "Support agent", `edit-${stamp}`);
      await page.getByRole("button", { name: "Add scenario" }).click();
      await page.getByRole("textbox", { name: "Name" }).fill("greeting");
      await page.getByRole("textbox", { exact: true, name: "Text" }).first().fill("hello");
      await page.getByRole("textbox", { exact: true, name: "Text" }).last().fill("Hi from a draft");
      await page.getByRole("button", { name: /^Move greeting/u }).press("ArrowUp");
      await page.getByRole("textbox", { name: "Test the draft" }).fill("hello there");
      await page.getByRole("button", { exact: true, name: "Test" }).click();
      const answered = await see(page, "greeting answered");
      await page.getByRole("button", { name: "Publish" }).click();
      const published = await see(page, "Published version 2");
      await page.getByRole("tab", { name: "Versions" }).click();
      await page.getByRole("button", { name: "Restore" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Restore" }).click();

      return [answered, published, await see(page, "Published as version 3")];
    },
    signsInItself: false,
    summary: "Add a scenario, move it, test the draft, publish it and restore the version before",
  },
  "mock-mcp": {
    files: [`${MOCK_PAGE}/mcp-section.tsx`, `${MOCK_PAGE}/request-inspector.tsx`],
    route: "/dashboard/mocks/[mock]",
    run: async ({ baseUrl, page, stamp }) => {
      const slug = `tools-${stamp}`;
      await createMock(page, baseUrl, "Blank", slug);
      const address = `${await page.getByText(`/m/`).first().textContent()}`;
      await page.getByText("MCP server", { exact: true }).click();
      await page.getByRole("textbox", { name: /MCP definition/u }).fill(MCP_SERVER);
      const listed = await see(page, "Scenarios: found");
      await page.getByRole("button", { name: "Publish" }).click();
      const published = await see(page, "Published version 2");
      await page.getByRole("tab", { name: "Settings" }).click();
      await page.getByRole("button", { name: "Make public" }).click();
      await see(page, "The mock is now public");
      const answered = await callTool(baseUrl, address, "lookupOrder", { id: "A-1" });
      await page.getByRole("tab", { name: "Requests" }).click();
      await page.getByRole("button", { name: /lookupOrder/u }).click();

      return [listed, published, answered, await see(page, "lookupOrder/found answered")];
    },
    signsInItself: false,
    summary: "Give a mock an MCP tool, call it, and read the call",
  },
  "mock-requests": {
    files: [`${MOCK_PAGE}/request-inspector.tsx`, `${MOCK_PAGE}/mock-settings.tsx`],
    route: "/dashboard/mocks/[mock]",
    run: async ({ baseUrl, page, stamp }) => {
      const slug = `calls-${stamp}`;
      await createMock(page, baseUrl, "Support agent", slug);
      const address = `${await page.getByText(`/m/`).first().textContent()}`;
      const refused = await askMock(baseUrl, address, "Where is my order?");
      await page.getByRole("tab", { name: "Settings" }).click();
      await page.getByRole("button", { name: "Make public" }).click();
      const isPublic = await see(page, "The mock is now public");
      const answered = await askMock(baseUrl, address, "Where is my order?");
      await page.getByRole("tab", { name: "Requests" }).click();
      await page.getByRole("button", { name: /Where is my order/u }).click();
      const traced = await see(page, "look-up-order answered");
      await page.getByRole("button", { name: "Create scenario" }).click();
      await page.getByRole("button", { name: "Publish" }).waitFor({ timeout: SEEN_WITHIN_MS });

      return [refused.slice(0, 8), isPublic, answered.slice(0, 8), traced];
    },
    signsInItself: false,
    summary: "Make a mock public, call it, read the request and turn it into a scenario",
  },
  "sign-in": {
    files: [AUTH_FORM, "packages/ui/src/components/otp-input.tsx"],
    route: "/auth/login",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/auth/login`);
      const email = page.getByRole("textbox", { name: "Email" });

      await email.fill("nope");
      await email.blur();
      const refused = await see(page, "Invalid email address");
      await email.fill(SEEDED_EMAIL);
      await email.press("Enter");
      const sent = await enterCode(page, SEEDED_EMAIL);
      const demo = "Demo";

      await openHydrated(page, `${baseUrl}/dashboard/collections`);
      await collectionInSidebar(page, demo).waitFor({ timeout: SEEN_WITHIN_MS });

      return [refused, sent, demo, await see(page, SEEDED_EMAIL)];
    },
    signsInItself: true,
    summary:
      "Correct a bad address, sign in with an emailed code and land on the seeded Demo collection",
  },
  "sign-in-mistyped": {
    files: [
      AUTH_FORM,
      "apps/web/src/lib/auth-failure.ts",
      "apps/web/src/app/(app)/_components/sign-out-button.tsx",
    ],
    route: "/auth/login",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/auth/login`);
      await page.getByRole("textbox", { name: "Email" }).fill(SEEDED_EMAIL);
      await page.getByRole("button", { name: "Continue with email" }).click();
      await see(page, "We sent a");
      const minted = mintSignInCode(SEEDED_EMAIL);

      await enterCodeWithinRateLimit(
        page,
        minted.startsWith("0") ? `1${minted.slice(1)}` : `0${minted.slice(1)}`,
      );
      const refused = await see(page, "That code isn't right");

      await page.locator(`${CODE_INPUT}[value='']`).waitFor({ timeout: SEEN_WITHIN_MS });
      await enterCodeWithinRateLimit(page, minted);
      await page.waitForURL(/\/dashboard/u, { timeout: SEEN_WITHIN_MS });
      await openHydrated(page, `${baseUrl}/dashboard/collections`);
      const landed = await see(page, "Demo");

      await page.getByRole("button", { name: "Sign out" }).click();
      await page.waitForURL(/\/auth\/login/u, { timeout: SEEN_WITHIN_MS });

      await page.getByRole("textbox", { name: "Email" }).waitFor({ timeout: SEEN_WITHIN_MS });

      return [refused, landed, `signed out to ${new URL(page.url()).pathname}, asked for an email`];
    },
    signsInItself: true,
    summary: "Mistype the emailed code, correct it, then sign out",
  },
} satisfies Record<string, Flow>;

export type FlowName = keyof typeof FLOWS;
