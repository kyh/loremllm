import type { apiKey } from "@repo/db/drizzle-schema";
import { type } from "@orpc/contract";

import { organizationBase } from "../base.ts";
import type { ApiKeyScope } from "./api-key-schema.ts";
import { createApiKeyInput, revokeApiKeyInput } from "./api-key-schema.ts";

interface ApiKey extends Pick<
  typeof apiKey.$inferSelect,
  "createdAt" | "id" | "lastUsedAt" | "name" | "start"
> {
  scopes: ApiKeyScope[];
}

/** `key` is the secret itself, which only this answer ever holds. */
interface CreatedApiKey extends ApiKey {
  key: string;
}

export const apiKeyContract = {
  create: organizationBase.input(createApiKeyInput).output(type<CreatedApiKey>()),
  list: organizationBase.output(type<ApiKey[]>()),
  revoke: organizationBase.input(revokeApiKeyInput).output(type<{ readonly success: true }>()),
};
