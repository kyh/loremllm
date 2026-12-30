import { z } from "zod";

/** What a project key can do. `keys:write` is for the command line's own key. */
export const API_KEY_SCOPES = ["mocks:call", "mocks:write", "requests:read", "keys:write"] as const;

export const apiKeyScope = z.enum(API_KEY_SCOPES);

export type ApiKeyScope = z.infer<typeof apiKeyScope>;

export const createApiKeyInput = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  scopes: z.array(apiKeyScope).min(1, "Pick at least one scope"),
});

export const revokeApiKeyInput = z.object({ id: z.string() });
