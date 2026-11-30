import { after, beforeEach } from "node:test";
import * as schema from "@repo/db/drizzle-schema";
import * as schemaAuth from "@repo/db/drizzle-schema-auth";
import { drizzle } from "drizzle-orm/libsql/web";
import { reset } from "drizzle-seed";

const testDatabaseUrl = process.env.TEST_TURSO_DATABASE_URL;
const isUnset = testDatabaseUrl === undefined || testDatabaseUrl === "";

if (isUnset && process.env.CI !== undefined && process.env.CI !== "") {
  throw new Error("CI must run the database suites: set TEST_TURSO_DATABASE_URL.");
}

// WARNING: fixtures and better-auth write through the app's connection, so under test it must be the test database.
if (!isUnset && process.env.TURSO_DATABASE_URL !== testDatabaseUrl) {
  throw new Error(
    "TURSO_DATABASE_URL must equal TEST_TURSO_DATABASE_URL under test: run `pnpm test`.",
  );
}

/**
 * `skip` for a suite that needs a real database: it runs only when TEST_TURSO_DATABASE_URL names a
 * disposable libSQL server with the schema pushed. CI must set it, so there an unset one throws.
 */
export const dbSuiteSkip = isUnset ? "TEST_TURSO_DATABASE_URL is unset" : false;

/**
 * Call once in a suite gated by `dbSuiteSkip`: every test starts from empty tables. The reset runs
 * on a connection opened from TEST_TURSO_DATABASE_URL itself, so it can empty no other database.
 */
export const resetDatabaseBeforeEach = () => {
  if (isUnset) {
    throw new Error("TEST_TURSO_DATABASE_URL is unset: gate the suite with dbSuiteSkip.");
  }

  const testDb = drizzle({ connection: { url: testDatabaseUrl } });

  beforeEach(async () => {
    // WARNING: over HTTP the reset's `PRAGMA foreign_keys = OFF` does not reach its deletes, so the app tables, which reference the auth ones, go first.
    await reset(testDb, { ...schema, ...schemaAuth });
  });

  after(() => {
    testDb.$client.close();
  });
};
