import type { User } from "better-auth";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { session as sessionSchema, user as userSchema } from "@repo/db/drizzle-schema-auth";
import { betterAuth } from "better-auth";
// WARNING: not `better-auth/adapters/drizzle`, which reads `db._.fullSchema`, gone in drizzle 1.0.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { APIError, createAuthMiddleware, formCsrfMiddleware } from "better-auth/api";
import { admin, emailOTP, genericOAuth, oAuthProxy, organization } from "better-auth/plugins";

import { EMAIL_MODE, EMAIL_OFF_WARNING, sendEmail } from "../email/send-email.ts";
import { env } from "../env.ts";
import { APP_URL, VERCEL_PRODUCTION_URL } from "./app-url.ts";
import { clientIpOptionsOf } from "./client-ip.ts";
import { FALLBACK_ORGANIZATION_SLUG, slugify } from "./utils.ts";

const sendsEmail = EMAIL_MODE.kind !== "off";

if (!sendsEmail) {
  console.warn(`[email] ${EMAIL_OFF_WARNING}`);
}

const trustedOrigins = [APP_URL];

const emulatorUrl = env.NEXT_PUBLIC_GITHUB_EMULATOR_URL;

const generateAvailableSlug = async (slug: string, attempt = 0) => {
  const org = await db.query.organization.findFirst({
    where: { slug },
  });

  if (org) {
    return await generateAvailableSlug(`${slug}-${attempt + 1}`, attempt + 1);
  }

  return slug;
};

const setActiveOrganization = async (session: { userId: string }) => {
  const firstOrg = await db.query.member.findFirst({
    where: { userId: session.userId },
  });

  return {
    data: {
      ...session,
      activeOrganizationId: firstOrg?.organizationId,
    },
  };
};

const backfillActiveOrganization = async (userId: string, organizationId: string) => {
  try {
    await db
      .update(sessionSchema)
      .set({ activeOrganizationId: organizationId })
      .where(eq(sessionSchema.userId, userId));
  } catch (error) {
    console.error("Failed to set active organization on sign-up session:", error);
  }
};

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
        before: async (session) => await setActiveOrganization(session),
      },
    },
    user: {
      create: {
        after: async (user) => {
          const defaultOrganization = await createDefaultOrganization(user);
          await backfillActiveOrganization(user.id, defaultOrganization.id);
        },
      },
    },
  },
  plugins: [
    oAuthProxy({
      currentURL: APP_URL,
      productionURL: VERCEL_PRODUCTION_URL ?? APP_URL,
    }),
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
    ...(emulatorUrl === undefined
      ? []
      : [
          genericOAuth({
            config: [
              {
                authorizationUrl: `${emulatorUrl}/login/oauth/authorize`,
                clientId: "loremllm-local-github",
                clientSecret: "loremllm-local-github-secret",
                providerId: "github",
                tokenUrl: `${emulatorUrl}/login/oauth/access_token`,
                userInfoUrl: `${emulatorUrl}/user`,
              },
            ],
          }),
        ]),
  ],
  rateLimit: {
    enabled: true,
    max: 10,
    storage: "database",
    window: 60,
  },
  secret: env.BETTER_AUTH_SECRET,
  socialProviders: {
    github: {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      redirectURI: `${APP_URL}/api/auth/callback/github`,
    },
  },
  trustedOrigins,
});

type Auth = typeof auth;

export type Session = Auth["$Infer"]["Session"];

const createDefaultOrganization = async (user: User) => {
  const slug = await generateAvailableSlug(slugify(user.name) || FALLBACK_ORGANIZATION_SLUG);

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
    await db.delete(userSchema).where(eq(userSchema.id, user.id));
    throw error;
  }
};
