import { can, os, requireActiveOrganization, requireSession } from "../orpc.ts";
import { permissionsOfRole } from "../access/permissions.ts";

const authed = os.organization.use(requireSession);
const scoped = authed.use(requireActiveOrganization);

export const organizationRouter = {
  current: scoped.current.handler(async ({ context }) => {
    const { membership } = context;

    const project = await context.db.query.organization.findFirst({
      columns: { id: true, name: true, slug: true },
      where: { id: membership.organizationId },
    });

    if (!project) {
      throw new Error(`No organization ${membership.organizationId} behind a membership`);
    }

    return {
      ...project,
      permissions: [...permissionsOfRole(membership.role)],
      role: membership.role,
    };
  }),

  list: authed.list.handler(async ({ context }) => {
    const { user } = context.session;

    const [memberships, invitations] = await Promise.all([
      context.db.query.member.findMany({
        orderBy: { createdAt: "asc" },
        where: { userId: user.id },
        with: { organization: { columns: { id: true, name: true, slug: true } } },
      }),
      user.emailVerified
        ? context.db.query.invitation.findMany({
            orderBy: { createdAt: "asc" },
            where: {
              email: user.email.toLowerCase(),
              expiresAt: { gt: new Date() },
              status: "pending",
            },
            with: {
              organization: { columns: { slug: true } },
              user: { columns: { email: true } },
            },
          })
        : [],
    ]);

    return {
      invitations: invitations.flatMap(({ id, organization, role, user: inviter }) =>
        organization && inviter
          ? [{ id, invitedBy: inviter.email, project: organization.slug, role }]
          : [],
      ),
      projects: memberships.flatMap(({ organization, role }) =>
        organization ? [{ ...organization, role }] : [],
      ),
    };
  }),

  members: scoped.members.use(can("mocks:read")).handler(async ({ context }) => {
    const { membership, organizationId, permissions } = context;

    const [members, invitations] = await Promise.all([
      context.db.query.member.findMany({
        orderBy: { createdAt: "asc" },
        where: { organizationId },
        with: { user: { columns: { email: true, name: true } } },
      }),
      permissions.has("members:write")
        ? context.db.query.invitation.findMany({
            columns: { email: true, expiresAt: true, id: true, role: true },
            orderBy: { createdAt: "asc" },
            where: { expiresAt: { gt: new Date() }, organizationId, status: "pending" },
          })
        : [],
    ]);

    return {
      invitations,
      members: members.flatMap(({ id, role, user }) =>
        user ? [{ id, isYou: id === membership.id, role, user }] : [],
      ),
    };
  }),
};
