import { waitlist } from "@repo/db/drizzle-schema";

import { env } from "../env.ts";
import { os } from "../orpc.ts";

export const waitlistRouter = {
  join: os.waitlist.join.handler(async ({ context, input }) => {
    const [created] = await context.db
      .insert(waitlist)
      .values({
        ...input,
        source: env.VERCEL_PROJECT_PRODUCTION_URL ?? "",
        userId: context.session?.user.id ?? null,
      })
      .returning();

    return {
      waitlist: created,
    };
  }),
};
