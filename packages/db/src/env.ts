const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The app's libSQL database, or undefined when unset or blank. */
export const tursoUrl = () => text(process.env.TURSO_DATABASE_URL);

/** The hosted database's token, or undefined when unset or blank: a local file needs none. */
export const tursoAuthToken = () => text(process.env.TURSO_AUTH_TOKEN);
