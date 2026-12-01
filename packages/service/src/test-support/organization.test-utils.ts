import { randomUUID } from "node:crypto";
import { db } from "@repo/db/drizzle-client";
import { mockCollection } from "@repo/db/drizzle-schema";
import { member, organization, session, user } from "@repo/db/drizzle-schema-auth";

import type { ORPCContext } from "../orpc.ts";

/**
 * Inserts a user and a live session for them, and returns the context a request of theirs carries.
 * The session's active organization is `activeOrganizationId`, none by default.
 */
export const createSignedInContext = async (
  email: string,
  activeOrganizationId: string | null = null,
) => {
  const [createdUser] = await db
    .insert(user)
    .values({ email, emailVerified: true, id: randomUUID(), name: "Test User" })
    .returning();

  if (!createdUser) {
    throw new Error("User was not inserted");
  }

  const [createdSession] = await db
    .insert(session)
    .values({
      activeOrganizationId,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      id: randomUUID(),
      token: randomUUID(),
      updatedAt: new Date(),
      userId: createdUser.id,
    })
    .returning();

  if (!createdSession) {
    throw new Error("Session was not inserted");
  }

  return {
    clientIp: undefined,
    db,
    session: { session: createdSession, user: createdUser },
  } satisfies ORPCContext;
};

type SignedInContext = Awaited<ReturnType<typeof createSignedInContext>>;

export const createOrganization = async (slug: string) => {
  const [created] = await db
    .insert(organization)
    .values({ createdAt: new Date(), id: randomUUID(), name: slug, slug })
    .returning();

  if (!created) {
    throw new Error("Organization was not inserted");
  }

  return created;
};

export const addMember = async (
  context: SignedInContext,
  organizationId: string,
  role = "owner",
) => {
  const [created] = await db
    .insert(member)
    .values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId,
      role,
      userId: context.session.user.id,
    })
    .returning();

  if (!created) {
    throw new Error("Member was not inserted");
  }

  return created;
};

/** A new organization `slug`, owned by a new signed-in user whose session has it active. */
export const createOwner = async (slug: string) => {
  const createdOrganization = await createOrganization(slug);
  const context = await createSignedInContext(`owner@${slug}.example`, createdOrganization.id);
  const membership = await addMember(context, createdOrganization.id);

  return { context, membership, organization: createdOrganization };
};

export const createCollection = async (
  organizationId: string,
  values: Pick<typeof mockCollection.$inferInsert, "isPublic" | "publicId">,
) => {
  const [created] = await db
    .insert(mockCollection)
    .values({ name: values.publicId, organizationId, ...values })
    .returning();

  if (!created) {
    throw new Error("Collection was not inserted");
  }

  return created;
};
