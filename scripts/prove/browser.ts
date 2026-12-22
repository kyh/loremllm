import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

import { chromiumPath } from "../env.ts";

const COLD_COMPILE_MS = 90_000;

const VIEWPORT = { height: 900, width: 1280 };

interface Cookie {
  readonly domain: string;
  readonly name: string;
  readonly path: string;
  readonly value: string;
}

/** The browser every flow shares: PROVE_CHROMIUM, else the one playwright-core installed. */
export const launchChromium = async () => {
  const executablePath = chromiumPath();

  try {
    return await chromium.launch(executablePath === undefined ? {} : { executablePath });
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);

    throw new Error(
      `could not launch Chromium (${reason}). ` +
        "Run `pnpm exec playwright-core install chromium-headless-shell`, " +
        "or point PROVE_CHROMIUM at a Chromium binary.",
      { cause: error },
    );
  }
};

/** Opens `url` in a context of its own, signed in when given a session's cookies. Close the page's context when done. */
export const openPage = async (
  browser: Browser,
  url: string,
  cookies: readonly Cookie[] | null,
) => {
  const context = await browser.newContext({ viewport: VIEWPORT });

  context.setDefaultNavigationTimeout(COLD_COMPILE_MS);

  if (cookies !== null) {
    await context.addCookies([...cookies]);
  }

  const page = await context.newPage();

  await page.goto(url);

  return page;
};
