const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** True when CI is set, where the database suites must run. */
export const isCi = () => text(process.env.CI) !== undefined;

/** The disposable database the suites run on, or undefined when unset or blank. */
export const testDatabaseUrl = () => text(process.env.TEST_TURSO_DATABASE_URL);

/** The database the app's own connection opens. */
export const appDatabaseUrl = () => text(process.env.TURSO_DATABASE_URL);
