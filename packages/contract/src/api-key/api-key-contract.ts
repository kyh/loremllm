import type { apiKey } from "@repo/db/drizzle-schema";
import { type } from "@orpc/contract";

import { organizationBase, publicBase } from "../base.ts";
import type { ApiKeyScope } from "./api-key-schema.ts";
import {
  approveLoginInput,
  claimLoginInput,
  createApiKeyInput,
  revokeApiKeyInput,
} from "./api-key-schema.ts";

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

/** A login nobody has approved yet, or the key it was approved for, which is handed out once. */
type ClaimedLogin =
  | { status: "approved"; key: string; project: string; scopes: ApiKeyScope[] }
  | { status: "pending" };

export const apiKeyContract = {
  approveLogin: organizationBase
    .input(approveLoginInput)
    .output(type<{ readonly success: true }>()),
  claimLogin: publicBase.input(claimLoginInput).output(type<ClaimedLogin>()),
  create: organizationBase.input(createApiKeyInput).output(type<CreatedApiKey>()),
  list: organizationBase.output(type<ApiKey[]>()),
  revoke: organizationBase.input(revokeApiKeyInput).output(type<{ readonly success: true }>()),
};
