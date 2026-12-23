import { randomUUID } from "node:crypto";
import { db } from "@repo/db/drizzle-client";
import { betterAuth } from "better-auth";
// WARNING: not `better-auth/adapters/drizzle`, which reads `db._.fullSchema`, gone in drizzle 1.0.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { APIError, createAuthMiddleware, formCsrfMiddleware } from "better-auth/api";
import { admin, emailOTP, organization } from "better-auth/plugins";

import { EMAIL_MODE, EMAIL_OFF_WARNING, sendEmail } from "../email/send-email.ts";
import { env } from "../env.ts";
import { APP_URL } from "./app-url.ts";
import { clientIpOptionsOf } from "./client-ip.ts";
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

// WARNING: better-auth checks no origin on a code's sign-in and answers success when its sender throws.
const guardSignInCodes = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/sign-in/email-otp") {
    await formCsrfMiddleware(ctx);
  }

  if (ctx.path === "/email-otp/send-verification-otp" && !sendsEmail) {
    throw APIError.from("SERVICE_UNAVAILABLE", {
      code: "EMAIL_DISABLED",
      message: "Sign-in by email is unavailable: this site sends no email.",
    });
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
  hooks: { before: guardSignInCodes },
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
    organization(),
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
  const membership = await db.query.member.findFirst({ where: { userId } });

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
