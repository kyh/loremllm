import { db } from "@repo/db/drizzle-client";
import { and, eq, gt } from "@repo/db";
import { invitation, member } from "@repo/db/drizzle-schema-auth";
import {
  PROJECT_ROLES,
  projectNameSchema,
  projectSlugSchema,
} from "@repo/contract/organization/organization-schema";
import { APIError } from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";
import { adminAc, defaultRoles, memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { z } from "zod";

import { sendEmail } from "../email/send-email.ts";
import { APP_URL } from "./app-url.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const INVITATION_DAYS = 7;
const MAX_INVITATIONS_PER_DAY = 30;
const MAX_MEMBERS = 50;
const MAX_PROJECTS = 20;

const badRequest = (message: string) =>
  APIError.from("BAD_REQUEST", { code: "INVALID_PROJECT", message });

const checkedProject = z.object({
  name: projectNameSchema.optional(),
  slug: projectSlugSchema.optional(),
});

const checkedRole = z.enum(PROJECT_ROLES, "Pick a role");

const check = async (schema: z.ZodType, value: string | { name?: string; slug?: string }) => {
  const { error } = await schema.safeParseAsync(value);

  if (error) {
    throw badRequest(error.issues[0]?.message ?? "Invalid project");
  }
};

/**
 * How better-auth runs projects, which it calls organizations. It serves its endpoints to any
 * signed-in user, so what the dashboard promises is checked here and not only in the pages.
 */
export const projectOptions = {
  invitationExpiresIn: (INVITATION_DAYS * DAY_MS) / 1000,
  membershipLimit: MAX_MEMBERS,
  organizationHooks: {
    beforeCreateInvitation: async ({ invitation: { role }, organization }) => {
      await check(checkedRole, role);

      const sentToday = await db.$count(
        invitation,
        and(
          eq(invitation.organizationId, organization.id),
          gt(invitation.createdAt, new Date(Date.now() - DAY_MS)),
        ),
      );

      if (sentToday >= MAX_INVITATIONS_PER_DAY) {
        throw APIError.from("TOO_MANY_REQUESTS", {
          code: "INVITATION_LIMIT",
          message: `A project can send ${MAX_INVITATIONS_PER_DAY} invitations a day. Try again tomorrow.`,
        });
      }
    },
    beforeCreateOrganization: async ({ organization }) => {
      await check(checkedProject, organization);
    },
    beforeDeleteOrganization: async ({ organization }) => {
      const members = await db.$count(member, eq(member.organizationId, organization.id));

      if (members > 1) {
        throw badRequest("Remove the other members first. Deleting a project can’t be undone.");
      }
    },
    beforeUpdateMemberRole: async ({ newRole }) => {
      await check(checkedRole, newRole);
    },
    beforeUpdateOrganization: async ({ organization }) => {
      await check(checkedProject, organization);
    },
  },
  organizationLimit: MAX_PROJECTS,
  roles: { ...defaultRoles, admin: adminAc, editor: memberAc, owner: ownerAc, viewer: memberAc },
  // WARNING: name the project by its slug: its name is free text, and this email goes to strangers.
  sendInvitationEmail: async ({ email, inviter, organization }) => {
    await sendEmail({
      subject: `Join ${organization.slug} on LoremLLM`,
      text: `${inviter.user.email} invited you to the project ${organization.slug} on LoremLLM.\n\nSign in with this email address to join: ${APP_URL}/dashboard\n\nThe invitation expires in ${INVITATION_DAYS} days. If you didn't expect it, ignore this email.`,
      to: email,
    });
  },
} satisfies OrganizationOptions;
