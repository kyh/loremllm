import { z } from "zod";

/** What a project key can do. `keys:write` is for the command line's own key. */
export const API_KEY_SCOPES = ["mocks:call", "mocks:write", "requests:read", "keys:write"] as const;

export const apiKeyScope = z.enum(API_KEY_SCOPES);

export type ApiKeyScope = z.infer<typeof apiKeyScope>;

const apiKeyName = z.string().trim().min(1, "Name is required").max(100);

export const createApiKeyInput = z.object({
  name: apiKeyName,
  scopes: z.array(apiKeyScope).min(1, "Pick at least one scope"),
});

export const revokeApiKeyInput = z.object({ id: z.string() });

/** `request` is the SHA-256 of a secret only the command line that asked holds. */
export const approveLoginInput = z.object({
  name: apiKeyName,
  request: z.string().regex(/^[0-9a-f]{64}$/u, "This link isn’t complete"),
});

export const claimLoginInput = z.object({ secret: z.string().min(32).max(128) });
