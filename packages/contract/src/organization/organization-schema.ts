import { z } from "zod";

/** What a member can be, most powerful first. */
export const PROJECT_ROLES = ["owner", "admin", "editor", "viewer"] as const;

export type ProjectRole = (typeof PROJECT_ROLES)[number];

/** One thing a caller may do in a project. A key's scopes and a member's role both grant some. */
export type Permission =
  | "keys:write"
  | "members:write"
  | "mocks:call"
  | "mocks:read"
  | "mocks:write"
  | "project:delete"
  | "requests:read";

export const projectNameSchema = z
  .string()
  .trim()
  .min(1, "Give the project a name")
  .max(60, "Use 60 characters or fewer");

/** A project's slug sits in every mock's address, so it holds only what a path segment can. */
export const projectSlugSchema = z
  .string()
  .max(60, "Use 60 characters or fewer")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, "Use lowercase letters, numbers and single hyphens");
