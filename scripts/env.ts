const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The app a script drives: SMOKE_URL, else the local dev server on PORT. */
export const appUrl = () =>
  text(process.env.SMOKE_URL) ?? `http://localhost:${text(process.env.PORT) ?? "3000"}`;

/** A Chromium for `pnpm prove` other than the one playwright-core installed, such as a system one. */
export const chromiumPath = () => text(process.env.PROVE_CHROMIUM);
