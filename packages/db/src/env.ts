const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The app's database, or undefined when unset or blank. */
export const tursoDatabaseUrl = () => text(process.env.TURSO_DATABASE_URL);

/** The hosted database's token; drizzle-kit rejects a blank one, so blank is undefined. */
export const tursoAuthToken = () => text(process.env.TURSO_AUTH_TOKEN);
