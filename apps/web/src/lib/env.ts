const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** True under `next dev`; Next inlines `NODE_ENV`, so this also holds in the browser bundle. */
export const isDevelopment = process.env.NODE_ENV === "development";

/** True in a production build or server. */
export const isProduction = process.env.NODE_ENV === "production";

/** When this build was made, or undefined when unset or blank. Next inlines it from `next.config.ts`. */
export const builtAt = () => text(process.env.BUILT_AT);
