import type { invitation, member, organization, user } from "@repo/db/drizzle-schema-auth";
import { type } from "@orpc/contract";

import { organizationBase, protectedBase } from "../base.ts";
import type { Permission } from "./organization-schema.ts";

type Project = Pick<typeof organization.$inferSelect, "id" | "name" | "slug">;

interface Membership extends Project {
  role: string;
}

type PendingInvitation = Pick<
  typeof invitation.$inferSelect,
  "email" | "expiresAt" | "id" | "role"
>;

/** An invitation the caller can accept. */
interface ReceivedInvitation extends Pick<PendingInvitation, "id" | "role"> {
  invitedBy: string;
  project: string;
}

interface CurrentProject extends Membership {
  permissions: Permission[];
}

interface ProjectMember extends Pick<typeof member.$inferSelect, "id" | "role"> {
  isYou: boolean;
  user: Pick<typeof user.$inferSelect, "email" | "name">;
}

/** A project is an organization in the database and in better-auth. */
export const organizationContract = {
  current: organizationBase.output(type<CurrentProject>()),
  list: protectedBase.output(type<{ invitations: ReceivedInvitation[]; projects: Membership[] }>()),
  members:
    organizationBase.output(type<{ invitations: PendingInvitation[]; members: ProjectMember[] }>()),
};
