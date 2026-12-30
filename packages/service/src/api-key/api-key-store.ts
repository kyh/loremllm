import { createHash, randomBytes } from "node:crypto";
import type { ApiKeyScope } from "@repo/contract/api-key/api-key-schema";
import { apiKeyScope } from "@repo/contract/api-key/api-key-schema";
import { ORPCError } from "@orpc/server";
import { eq } from "@repo/db";
import type { Db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { z } from "zod";

const KEY_PREFIX = "lm_live_";

const START_LENGTH = KEY_PREFIX.length + 4;

const USED_EVERY_MS = 60_000;

const MAX_KEYS = 50;

/** Whoever holds a project key: the project, and what the key can do there. */
export interface ApiKeyPrincipal {
  id: string;
  organizationId: string;
  scopes: ApiKeyScope[];
}

const storedScopes = z.array(apiKeyScope);

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export const apiKeyFields = (row: typeof apiKey.$inferSelect) => ({
  createdAt: row.createdAt,
  id: row.id,
  lastUsedAt: row.lastUsedAt,
  name: row.name,
  scopes: storedScopes.parse(row.scopes),
  start: row.start,
});

export const refuseFullProject = async (db: Pick<Db, "$count">, organizationId: string) => {
  if ((await db.$count(apiKey, eq(apiKey.organizationId, organizationId))) >= MAX_KEYS) {
    throw new ORPCError("CONFLICT", {
      message: `A project can have ${MAX_KEYS} keys. Revoke one you no longer use.`,
    });
  }
};

/** Makes a key and stores its hash. The key itself is only in what this returns. */
export const createApiKey = async (
  db: Pick<Db, "insert">,
  values: { name: string; organizationId: string; scopes: ApiKeyScope[]; userId?: string },
) => {
  const key = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;

  const [created] = await db
    .insert(apiKey)
    .values({
      hash: sha256(key),
      name: values.name,
      organizationId: values.organizationId,
      scopes: [...new Set(values.scopes)],
      start: key.slice(0, START_LENGTH),
      userId: values.userId,
    })
    .returning();

  if (created === undefined) {
    throw new Error("The key was not saved");
  }

  return { ...apiKeyFields(created), key };
};

const credentialOf = (headers: Headers) => {
  const bearer = /^Bearer\s+(?<token>\S+)$/iu.exec(headers.get("authorization") ?? "");
  const credential = bearer?.groups?.token ?? headers.get("x-api-key") ?? undefined;

  return credential?.startsWith(KEY_PREFIX) === true ? credential : undefined;
};

/** Who a request's project key belongs to, or undefined without a key that works. */
export const authenticateApiKey = async (db: Db, headers: Headers) => {
  const credential = credentialOf(headers);

  if (credential === undefined) {
    return null;
  }

  const found = await db.query.apiKey.findFirst({ where: { hash: sha256(credential) } });

  if (found === undefined) {
    return null;
  }

  const now = new Date();

  if (found.lastUsedAt === null || now.getTime() - found.lastUsedAt.getTime() > USED_EVERY_MS) {
    await db.update(apiKey).set({ lastUsedAt: now }).where(eq(apiKey.id, found.id));
  }

  const principal: ApiKeyPrincipal = {
    id: found.id,
    organizationId: found.organizationId,
    scopes: storedScopes.parse(found.scopes),
  };

  return principal;
};
