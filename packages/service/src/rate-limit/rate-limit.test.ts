import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";

import { dbSuiteSkip, resetDatabaseBeforeEach } from "../test-support/db-suite.test-utils.ts";
import { consumeRateLimit, enforceRateLimit } from "./rate-limit.ts";

const RULE = { max: 3, windowSeconds: 60 };
const NOW = 1_800_000_000_000;

const consumeTimes = async (key: string, times: number, now = NOW) =>
  await Promise.all(
    Array.from({ length: times }, async () => await consumeRateLimit(db, key, RULE, now)),
  );

describe("consumeRateLimit", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("allows `max` requests in a window, however many arrive at once, and refuses the rest", async () => {
    const decisions = await consumeTimes("a", 5);

    assert.equal(decisions.filter((decision) => decision.allowed).length, RULE.max);
    assert.deepEqual(
      decisions.filter((decision) => !decision.allowed),
      [
        { allowed: false, retryAfterSeconds: 60 },
        { allowed: false, retryAfterSeconds: 60 },
      ],
    );
  });

  test("tells a refused client when its window ends", async () => {
    await consumeTimes("a", RULE.max);

    assert.deepEqual(await consumeRateLimit(db, "a", RULE, NOW + 45_000), {
      allowed: false,
      retryAfterSeconds: 15,
    });
  });

  test("starts a new window once the window's first request is a window old", async () => {
    await consumeTimes("a", RULE.max + 2);

    assert.deepEqual(await consumeRateLimit(db, "a", RULE, NOW + 60_000), { allowed: true });
    assert.deepEqual(
      await db
        .select({ count: rateLimit.count, key: rateLimit.key, lastRequest: rateLimit.lastRequest })
        .from(rateLimit),
      [{ count: 1, key: "a", lastRequest: NOW + 60_000 }],
    );
  });

  test("never refuses a steady caller who stays under the cap", async () => {
    const decisions = [
      await consumeRateLimit(db, "a", RULE, NOW),
      await consumeRateLimit(db, "a", RULE, NOW + 25_000),
      await consumeRateLimit(db, "a", RULE, NOW + 50_000),
      await consumeRateLimit(db, "a", RULE, NOW + 75_000),
      await consumeRateLimit(db, "a", RULE, NOW + 100_000),
    ];

    assert.ok(decisions.every((decision) => decision.allowed));
  });

  test("counts each key on its own", async () => {
    await consumeTimes("a", RULE.max);

    assert.deepEqual(await consumeRateLimit(db, "b", RULE), { allowed: true });
  });
});

describe("enforceRateLimit", { skip: dbSuiteSkip }, () => {
  resetDatabaseBeforeEach();

  test("fails over the cap with TOO_MANY_REQUESTS and the seconds left", async () => {
    const rule = { max: 1, windowSeconds: 60 };
    await enforceRateLimit(db, "a", rule);

    await assert.rejects(enforceRateLimit(db, "a", rule), {
      code: "TOO_MANY_REQUESTS",
      data: { retryAfterSeconds: 60 },
    });
  });
});
