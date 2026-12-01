import { collectionRouter } from "./collection/collection-router.ts";
import { interactionRouter } from "./interaction/interaction-router.ts";
import { organizationRouter } from "./organization/organization-router.ts";
import { os } from "./orpc.ts";
import { waitlistRouter } from "./waitlist/waitlist-router.ts";

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({
  collection: collectionRouter,
  interaction: interactionRouter,
  organization: organizationRouter,
  waitlist: waitlistRouter,
});
