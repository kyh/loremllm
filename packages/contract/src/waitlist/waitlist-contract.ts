import type { waitlist } from "@repo/db/drizzle-schema";
import { type } from "@orpc/contract";

import { publicBase } from "../base.ts";
import { joinWaitlistInput } from "./waitlist-schema.ts";

export const waitlistContract = {
  join: publicBase
    .input(joinWaitlistInput)
    .output(type<{ waitlist: typeof waitlist.$inferSelect | undefined }>()),
};
