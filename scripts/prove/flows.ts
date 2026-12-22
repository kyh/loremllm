import type { Page } from "playwright-core";

import { mintSignInCode, SEEDED_EMAIL } from "../app-session.ts";

/** What a flow gets: a page already signed in (unless the flow signs in itself) and the run's id. */
interface FlowContext {
  readonly page: Page;
  readonly baseUrl: string;
  readonly stamp: string;
}

/** One feature an agent can reach directly, and the words on screen that prove it worked. */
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

const openHydrated = async (page: Page, url: string) => {
  await page.goto(url, { waitUntil: "networkidle" });
};

const DASHBOARD = "apps/web/src/app/(app)/dashboard/_components";

/** Every flow `pnpm prove` can drive, by name. `pnpm prove --list` prints this map. */
export const FLOWS = {
  collections: {
    files: [
      `${DASHBOARD}/mock-dashboard.tsx`,
      `${DASHBOARD}/collection-settings.tsx`,
      "packages/service/src/collection/collection-router.ts",
    ],
    route: "/dashboard",
    run: async ({ baseUrl, page, stamp }) => {
      const name = `Proved ${stamp}`;

      await openHydrated(page, `${baseUrl}/dashboard`);
      await page.getByRole("button", { exact: true, name: "New" }).click();
      const dialog = page.getByRole("dialog");

      await dialog.getByRole("textbox", { name: "Collection name" }).fill(name);
      await dialog.locator("button[type='submit']").click();
      const created = await see(page, "Collection created");

      await page.getByRole("button", { name: "Make public" }).click();
      const shared = await see(page, "Collection is now public");

      await page.getByRole("button", { exact: true, name: "Delete" }).click();
      const asked = await see(page, `Delete "${name}"?`);

      await page
        .getByRole("alertdialog")
        .getByRole("button", { exact: true, name: "Delete" })
        .click();

      return [created, shared, asked, await see(page, "Collection deleted")];
    },
    signsInItself: false,
    summary: "Create a collection, make it public, then delete it after confirming",
  },
  "docs-search": {
    files: ["apps/web/src/app/api/search/route.ts", "apps/web/src/app/(docs)/layout.tsx"],
    route: "/docs",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/docs`);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("combobox", { name: "Search" }).fill("stream");
      const hit = page.getByRole("option").filter({ hasText: /stream/iu });

      await hit.first().click();
      await page.waitForURL(/\/docs\/./u, { timeout: SEEN_WITHIN_MS });

      return [`opened ${new URL(page.url()).pathname}`];
    },
    signsInItself: true,
    summary: "Search the docs and open the first hit",
  },
  "sign-in": {
    files: [
      "apps/web/src/app/(auth)/_components/auth-form.tsx",
      "apps/web/src/app/(app)/_components/sign-out-button.tsx",
      "apps/web/src/lib/auth-failure.ts",
      "packages/ui/src/components/otp-input.tsx",
    ],
    route: "/auth/login",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/auth/login`);
      await page.getByRole("textbox", { name: "Email" }).fill(SEEDED_EMAIL);
      await page.getByRole("button", { name: "Continue with email" }).click();
      const sent = await see(page, "We sent a");
      const code = page.locator("input[autocomplete='one-time-code']");
      const minted = mintSignInCode(SEEDED_EMAIL);

      await code.fill(minted.startsWith("0") ? `1${minted.slice(1)}` : `0${minted.slice(1)}`);
      const refused = await see(page, "That code isn't right");

      await page.waitForFunction(
        "document.querySelector(\"[autocomplete='one-time-code']\").value === ''",
      );
      await code.fill(minted);
      await page.waitForURL(/\/dashboard/u, { timeout: SEEN_WITHIN_MS });
      const landed = await see(page, "Demo");

      await page.getByRole("button", { name: "Sign out" }).click();
      await page.waitForURL(/\/auth\/login/u, { timeout: SEEN_WITHIN_MS });

      return [sent, refused, landed, `signed out to ${new URL(page.url()).pathname}`];
    },
    signsInItself: true,
    summary: "Mistype the emailed code, sign in with the right one, then sign out",
  },
} satisfies Record<string, Flow>;

export type FlowName = keyof typeof FLOWS;
