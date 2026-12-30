import { z } from "zod";

const slug = z.string().min(1);

const definition = z.record(z.string(), z.json());

/** Who edits a mock: the dashboard, or a config file through `loremllm push`. */
const managedBy = z.enum(["config", "dashboard"]).optional();

const version = z.coerce.number().int().min(1);

export const mockInput = z.object({ mock: slug });

export const createMockInput = z.object({ definition, managedBy });

export const replaceMockInput = z.object({
  /** Refuse unless this is still the latest version. */
  baseVersion: version.optional(),
  definition,
  managedBy,
  mock: slug,
});

export const updateMockInput = z.object({ changes: definition, managedBy, mock: slug });

export const mockVersionInput = z.object({ mock: slug, version });

export const listRequestsInput = z.object({
  /** Only requests older than this one's cursor, for the next page. */
  before: z.string().optional(),
  conversation: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  mock: slug,
  /** Only requests whose prompt contains this. */
  prompt: z.string().optional(),
  scenario: z.string().optional(),
  since: z.coerce.date().optional(),
  status: z.coerce.number().int().optional(),
  /** Only requests no scenario answered. */
  unmatched: z.union([z.boolean(), z.stringbool()]).optional(),
});

export const requestInput = z.object({ id: z.string(), mock: slug });

export const resetConversationsInput = z.object({
  conversation: z.string().optional(),
  mock: slug,
});

export const testMockInput = z.object({
  definition,
  prompt: z.string(),
  system: z.string().optional(),
  /** Ends the request with this tool's result, as an agent's next step would. */
  toolResult: z.object({ name: z.string().min(1), output: z.json() }).optional(),
});
