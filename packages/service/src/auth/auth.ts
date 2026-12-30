import { randomUUID } from "node:crypto";
import { db } from "@repo/db/drizzle-client";
import { betterAuth } from "better-auth";
// WARNING: not `better-auth/adapters/drizzle`, which reads `db._.fullSchema`, gone in drizzle 1.0.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { APIError, createAuthMiddleware, formCsrfMiddleware } from "better-auth/api";
import { admin, emailOTP, organization } from "better-auth/plugins";
import { and, eq } from "@repo/db";
import { apiKey } from "@repo/db/drizzle-schema";
import { session as sessionTable } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { EMAIL_MODE, EMAIL_OFF_WARNING, sendEmail } from "../email/send-email.ts";
import { env } from "../env.ts";
import { APP_URL } from "./app-url.ts";
import { clientIpOptionsOf } from "./client-ip.ts";
import { projectOptions } from "./project-options.ts";
import { FALLBACK_ORGANIZATION_SLUG, isSlugCollision, slugify } from "./utils.ts";

const sendsEmail = EMAIL_MODE.kind !== "off";

if (!sendsEmail) {
  console.warn(`[email] ${EMAIL_OFF_WARNING}`);
}

const trustedOrigins = [APP_URL];

const generateAvailableSlug = async (slug: string, attempt = 0) => {
  const org = await db.query.organization.findFirst({
    where: { slug },
  });

  if (org) {
    return await generateAvailableSlug(`${slug}-${attempt + 1}`, attempt + 1);
  }

  return slug;
};

const MAX_SLUG_ATTEMPTS = 3;

const slugFor = async (baseSlug: string, attempt: number) =>
  attempt === 1 ? await generateAvailableSlug(baseSlug) : `${baseSlug}-${randomUUID().slice(0, 8)}`;

const resendSchema = z.object({ resend: z.literal(true) });

// WARNING: better-auth checks no origin on a code's sign-in and answers success when its sender throws.
const guardRequests = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/sign-in/email-otp") {
    await formCsrfMiddleware(ctx);
  }

  if (ctx.path === "/email-otp/send-verification-otp" && !sendsEmail) {
    throw APIError.from("SERVICE_UNAVAILABLE", {
      code: "EMAIL_DISABLED",
      message: "Sign-in by email is unavailable: this site sends no email.",
    });
  }

  if (ctx.path === "/organization/invite-member" && resendSchema.safeParse(ctx.body).success) {
    throw APIError.from("BAD_REQUEST", {
      code: "RESEND_UNSUPPORTED",
      message: "Cancel the invitation and send a new one.",
    });
  }
});

const leftSchema = z.object({ organizationId: z.string(), userId: z.string() });

// WARNING: `/organization/leave` runs none of better-auth's organization hooks.
const settleAfterLeaving = createAuthMiddleware(async (ctx) => {
  const left = leftSchema.safeParse(ctx.context.returned);

  if (ctx.path === "/organization/leave" && left.success) {
    await settleMember(left.data);
  }
});

export const auth = betterAuth({
  advanced: {
    defaultCookieAttributes: {
      // WARNING: loosening sameSite to "none" hands the session cookie to every site; it is half of /api/orpc's forgery defense.
      sameSite: "lax",
    },
    ipAddress: clientIpOptionsOf(env),
  },
  baseURL: APP_URL,
  database: drizzleAdapter(db, {
    provider: "sqlite",
  }),
  hooks: { after: settleAfterLeaving, before: guardRequests },
  databaseHooks: {
    session: {
      create: {
        // WARNING: create the organization here, not in user.create.after: a server that dies mid-sign-up never runs that again, and the next sign-in does run this.
        before: async (session) => ({
          data: { activeOrganizationId: await activeOrganizationIdOf(session.userId) },
        }),
      },
    },
  },
  plugins: [
    organization({
      ...projectOptions,
      organizationHooks: {
        ...projectOptions.organizationHooks,
        afterDeleteOrganization: async ({ organization: deleted, user }) => {
          await settleMember({ organizationId: deleted.id, userId: user.id });
        },
        afterRemoveMember: async ({ member }) => {
          await settleMember(member);
        },
        afterUpdateMemberRole: async ({ member }) => {
          await deleteLoginKeys(member);
        },
      },
    }),
    emailOTP({
      sendVerificationOTP: async ({ email, otp, type }) => {
        if (type !== "sign-in" || !sendsEmail) {
          return;
        }

        await sendEmail({
          subject: "Your sign-in code",
          text: `Your sign-in code is ${otp}. It expires in 5 minutes. If you didn't ask for it, ignore this email.`,
          to: email,
        });
      },
    }),
    admin(),
  ],
  rateLimit: {
    enabled: true,
    max: 10,
    customRules: { "/organization/invite-member": { max: 5, window: 60 } },
    storage: "database",
    window: 60,
  },
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins,
});

type Auth = typeof auth;

export type Session = Auth["$Infer"]["Session"];

const createPersonalOrganization = async (user: { id: string; name: string }, attempt = 1) => {
  const slug = await slugFor(slugify(user.name) || FALLBACK_ORGANIZATION_SLUG, attempt);

  try {
    return await auth.api.createOrganization({
      body: {
        metadata: {
          personal: true,
        },
        name: "Personal Organization",
        slug,
        userId: user.id,
      },
    });
  } catch (error) {
    if (attempt < MAX_SLUG_ATTEMPTS && isSlugCollision(error)) {
      return await createPersonalOrganization(user, attempt + 1);
    }

    throw error;
  }
};

const activeOrganizationIdOf = async (userId: string) => {
  const membership = await db.query.member.findFirst({
    orderBy: { createdAt: "asc" },
    where: { userId },
  });

  if (membership) {
    return membership.organizationId;
  }

  const user = await db.query.user.findFirst({ where: { id: userId } });

  if (!user) {
    throw new Error(`No user ${userId} to start a session for`);
  }

  const created = await createPersonalOrganization(user);

  return created.id;
};

interface Seat {
  organizationId: string;
  userId: string;
}

const deleteLoginKeys = async ({ organizationId, userId }: Seat) => {
  await db
    .delete(apiKey)
    .where(and(eq(apiKey.organizationId, organizationId), eq(apiKey.userId, userId)));
};

const settleMember = async ({ organizationId, userId }: Seat) => {
  await deleteLoginKeys({ organizationId, userId });
  await db
    .update(sessionTable)
    .set({ activeOrganizationId: await activeOrganizationIdOf(userId) })
    .where(
      and(eq(sessionTable.userId, userId), eq(sessionTable.activeOrganizationId, organizationId)),
    );
};
