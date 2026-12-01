import { sql } from "@repo/db";
import type { Db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";

const NO_TRUSTED_IP = "no-trusted-ip";

export interface RateLimitRule {
  max: number;
  windowSeconds: number;
}

/**
 * The `rate_limit` key for one client of one limited operation. With no trusted client IP (off
 * Vercel) every caller shares one bucket per operation, as better-auth's own limiter does.
 */
export const rateLimitKeyOf = (operation: string, clientIp: string | undefined) =>
  `${operation}:${clientIp ?? NO_TRUSTED_IP}`;

/**
 * Counts one request against `key` in better-auth's `rate_limit` table, with its rule: a window
 * restarts once `windowSeconds` pass after the last allowed request. One upsert decides, so
 * concurrent requests cannot all pass a stale read.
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
        lastRequest: sql`CASE WHEN ${windowOver} OR ${rateLimit.count} < ${rule.max} THEN ${now} ELSE ${rateLimit.lastRequest} END`,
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
