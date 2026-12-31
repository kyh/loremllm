import { sql } from "@repo/db";
import { ORPCError } from "@orpc/server";
import type { Db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";

// WARNING: keep the window at or under better-auth's longest (60s): its pruning deletes `rate_limit` rows older than that.
const PROJECT_RATE_LIMIT = { max: 600, windowSeconds: 60 };

interface RateLimitRule {
  max: number;
  windowSeconds: number;
}

/**
 * Counts one request against `key` in better-auth's `rate_limit` table, in fixed windows:
 * `lastRequest` holds the window's first request, so a steady caller under the cap is never
 * refused. One upsert decides, so concurrent requests cannot all pass a stale read.
 */
export const consumeRateLimit = async (
  db: Db,
  key: string,
  rule: RateLimitRule,
  now = Date.now(),
) => {
  const windowMs = rule.windowSeconds * 1000;
  const windowOver = sql`${now} - ${rateLimit.lastRequest} >= ${windowMs}`;

  const [row] = await db
    .insert(rateLimit)
    .values({ count: 1, id: crypto.randomUUID(), key, lastRequest: now })
    .onConflictDoUpdate({
      set: {
        count: sql`CASE WHEN ${windowOver} THEN 1 ELSE ${rateLimit.count} + 1 END`,
        lastRequest: sql`CASE WHEN ${windowOver} THEN ${now} ELSE ${rateLimit.lastRequest} END`,
      },
      target: rateLimit.key,
    })
    .returning({ count: rateLimit.count, lastRequest: rateLimit.lastRequest });

  if (row === undefined || row.count <= rule.max) {
    return { allowed: true } as const;
  }

  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((row.lastRequest + windowMs - now) / 1000)),
  } as const;
};

/** Counts one request against `key`, and fails with TOO_MANY_REQUESTS (a 429) over the cap. */
export const enforceRateLimit = async (db: Db, key: string, rule: RateLimitRule) => {
  const decision = await consumeRateLimit(db, key, rule);

  if (!decision.allowed) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      data: { retryAfterSeconds: decision.retryAfterSeconds },
      message: `Too many requests. Try again in ${decision.retryAfterSeconds}s.`,
    });
  }
};

/** Counts one public request against the project it asks: its collections, mocks and API share a limit. */
export const enforceProjectRateLimit = async (db: Db, organizationId: string) => {
  await enforceRateLimit(db, `project:${organizationId}`, PROJECT_RATE_LIMIT);
};
