import { defineRelations } from "drizzle-orm";

import * as schema from "./drizzle-schema.ts";
import * as schemaAuth from "./drizzle-schema-auth.ts";

export const relations = defineRelations({ ...schema, ...schemaAuth }, (r) => ({
  invitation: {
    organization: r.one.organization({ from: r.invitation.organizationId, to: r.organization.id }),
    user: r.one.user({ from: r.invitation.inviterId, to: r.user.id }),
  },
  member: {
    organization: r.one.organization({ from: r.member.organizationId, to: r.organization.id }),
    user: r.one.user({ from: r.member.userId, to: r.user.id }),
  },
  mock: {
    organization: r.one.organization({ from: r.mock.organizationId, to: r.organization.id }),
  },
  mockCollection: {
    interactions: r.many.mockInteraction({
      from: r.mockCollection.id,
      to: r.mockInteraction.collectionId,
    }),
  },
  mockInteraction: {
    collection: r.one.mockCollection({
      from: r.mockInteraction.collectionId,
      to: r.mockCollection.id,
    }),
  },
  waitlist: {
    user: r.one.user({ from: r.waitlist.userId, to: r.user.id }),
  },
}));
