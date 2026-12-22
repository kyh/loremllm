const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The database the app's own connection opens, or undefined when unset or blank. */
export const tursoUrl = () => text(process.env.TURSO_DATABASE_URL);

/** The disposable database the suites run on, or undefined when unset or blank. */
export const testTursoUrl = () => text(process.env.TEST_TURSO_DATABASE_URL);

/** Whether this run is CI's, where a skipped database suite would hide a failure. */
export const runsInCi = () => text(process.env.CI) !== undefined;
