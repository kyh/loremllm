const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The app a script drives: SMOKE_URL, else the local dev server on PORT. */
export const appUrl = () =>
  text(process.env.SMOKE_URL) ?? `http://localhost:${text(process.env.PORT) ?? "3000"}`;

/** The database this process was pointed at, or undefined when unset or blank. */
export const databaseUrl = () => text(process.env.TURSO_DATABASE_URL);

/** What embeds the seeded interactions, or undefined when unset or blank. */
export const aiGatewayKey = () => text(process.env.AI_GATEWAY_API_KEY);

/** A Chromium for `pnpm e2e` other than the one playwright-core installed, such as a system one. */
export const chromiumPath = () => text(process.env.E2E_CHROMIUM);

/** What a program a script starts gets from this process: the way to its own programs, and no secret. */
export const inheritedEnv = () => ({ HOME: process.env.HOME, PATH: process.env.PATH });
