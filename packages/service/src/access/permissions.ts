import type { ApiKeyScope } from "@repo/contract/api-key/api-key-schema";
import type { Permission, ProjectRole } from "@repo/contract/organization/organization-schema";

const SCOPE_PERMISSIONS = {
  "keys:write": ["keys:write"],
  "mocks:call": ["mocks:call", "mocks:read"],
  "mocks:write": ["mocks:read", "mocks:write"],
  "requests:read": ["requests:read"],
} satisfies Record<ApiKeyScope, Permission[]>;

const VIEWER: Permission[] = ["mocks:call", "mocks:read", "requests:read"];
const EDITOR: Permission[] = [...VIEWER, "mocks:write"];
const ADMIN: Permission[] = [...EDITOR, "keys:write", "members:write"];

const ROLES = {
  admin: ADMIN,
  editor: EDITOR,
  owner: [...ADMIN, "project:delete"],
  viewer: VIEWER,
} satisfies Record<ProjectRole, Permission[]>;

const ROLE_PERMISSIONS = new Map<string, Permission[]>([
  ...Object.entries(ROLES),
  ["member", EDITOR],
]);

export const permissionsOfScopes = (scopes: ApiKeyScope[]) =>
  new Set<Permission>(scopes.flatMap((scope) => SCOPE_PERMISSIONS[scope]));

/** better-auth keeps several roles in one comma-separated string. An unknown role grants nothing. */
export const permissionsOfRole = (role: string) =>
  new Set(role.split(",").flatMap((name) => ROLE_PERMISSIONS.get(name.trim()) ?? []));
