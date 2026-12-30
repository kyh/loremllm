import { apiKeyRouter } from "./api-key/api-key-router.ts";
import { collectionRouter } from "./collection/collection-router.ts";
import { interactionRouter } from "./interaction/interaction-router.ts";
import { mockRouter } from "./mock/mock-router.ts";
import { organizationRouter } from "./organization/organization-router.ts";
import { os } from "./orpc.ts";
import { waitlistRouter } from "./waitlist/waitlist-router.ts";

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({
  apiKey: apiKeyRouter,
  collection: collectionRouter,
  interaction: interactionRouter,
  mock: mockRouter,
  organization: organizationRouter,
  waitlist: waitlistRouter,
});
