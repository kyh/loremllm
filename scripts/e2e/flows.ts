import { setTimeout as sleep } from "node:timers/promises";
import type { Page } from "playwright-core";

import { mintSignInCode, SEEDED_EMAIL } from "../app-session.ts";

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

const signInThroughForm = async (page: Page, email: string) => {
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  const sent = await see(page, "We sent a");
  await page.locator(CODE_INPUT).fill(mintSignInCode(email));
  await page.waitForURL(/\/dashboard/u, { timeout: SEEN_WITHIN_MS });

  return sent;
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
  await openHydrated(page, `${baseUrl}/dashboard`);
  await page.getByRole("button", { exact: true, name: "New" }).click();
  const dialog = page.getByRole("dialog");

  await dialog.getByRole("textbox", { name: "Collection name" }).fill(name);
  await dialog.getByRole("button", { name: "Create collection" }).click();
  const created = await see(page, "Collection created");

  await dialog.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });
  await openedCollection(page, name).waitFor({ timeout: SEEN_WITHIN_MS });

  return created;
};

/** Every flow `pnpm e2e` can drive, by name. `pnpm e2e --list` prints this map. */
export const FLOWS = {
  "collection-create": {
    files: [`${DASHBOARD}/mock-dashboard.tsx`, `${DASHBOARD}/endpoint-card.tsx`],
    route: "/dashboard",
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
    route: "/dashboard",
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
    route: "/dashboard",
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
  "sign-in": {
    files: [AUTH_FORM, "packages/ui/src/components/otp-input.tsx"],
    route: "/auth/login",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/auth/login`);
      const sent = await signInThroughForm(page, SEEDED_EMAIL);
      const demo = "Demo";

      await collectionInSidebar(page, demo).waitFor({ timeout: SEEN_WITHIN_MS });

      return [sent, demo, await see(page, SEEDED_EMAIL)];
    },
    signsInItself: true,
    summary: "Sign in with an emailed code and land on the seeded Demo collection",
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
