import { z } from "zod";

export const getOrganizationInput = z.object({
  slug: z.string(),
});

export const authMetadata = z.object({
  personal: z.boolean().optional(),
});
