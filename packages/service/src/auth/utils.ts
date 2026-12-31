import { APIError } from "better-auth/api";
import { z } from "zod";

const MAX_BASE_SLUG = 40;

/**
 * NFKD preserves ASCII base letters. Names without one yield an empty slug; callers supply a
 * fallback. The length leaves room for the suffix a taken slug gets.
 */
export const slugify = (str: string) =>
  str
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9\s-]/gu, "")
    .replaceAll(/\s+/gu, "-")
    .replaceAll(/-+/gu, "-")
    .slice(0, MAX_BASE_SLUG)
    .replaceAll(/^-|-$/gu, "");

/** Base slug for organizations whose name slugifies to "" — see `slugify`. */
export const FALLBACK_ORGANIZATION_SLUG = "workspace";

const slugViolationSchema = z.object({
  cause: z.object({ message: z.string().includes("UNIQUE constraint failed: organization.slug") }),
});

/**
 * Whether a slug was taken between picking it and saving it, told by better-auth or by the
 * database. Drizzle wraps the driver's error, so SQLite's message sits on its `cause`.
 */
export const isSlugCollision = (cause: unknown) =>
  cause instanceof APIError
    ? /slug|already (?:exists|taken)/iu.test(cause.message)
    : slugViolationSchema.safeParse(cause).success;
