import type { ApiKeyScope } from "@repo/contract/api-key/api-key-schema";

/** One thing a caller may do in a project. A key's scopes and a member's role both grant some. */
export type Permission =
  | "keys:write"
  | "mocks:call"
  | "mocks:read"
  | "mocks:write"
  | "requests:read";

const SCOPE_PERMISSIONS = {
  "keys:write": ["keys:write"],
  "mocks:call": ["mocks:call", "mocks:read"],
  "mocks:write": ["mocks:read", "mocks:write"],
  "requests:read": ["requests:read"],
} satisfies Record<ApiKeyScope, Permission[]>;

const VIEWER: Permission[] = ["mocks:call", "mocks:read", "requests:read"];
const EDITOR: Permission[] = [...VIEWER, "mocks:write"];
const ADMIN: Permission[] = [...EDITOR, "keys:write"];

const ROLE_PERMISSIONS = new Map([
  ["admin", ADMIN],
  ["editor", EDITOR],
  ["member", EDITOR],
  ["owner", ADMIN],
  ["viewer", VIEWER],
]);

export const permissionsOfScopes = (scopes: ApiKeyScope[]) =>
  new Set<Permission>(scopes.flatMap((scope) => SCOPE_PERMISSIONS[scope]));

/** better-auth keeps several roles in one comma-separated string. An unknown role grants nothing. */
export const permissionsOfRole = (role: string) =>
  new Set(role.split(",").flatMap((name) => ROLE_PERMISSIONS.get(name.trim()) ?? []));
