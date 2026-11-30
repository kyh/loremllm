---
name: practices-drizzle
description: How this repo does Drizzle on Turso/libSQL and the public docs each convention follows (the schema flow, the client and the local server). Use before changing the database schema, the drizzle config, the client or the push scripts, so the change follows the current upstream guide.
---

# Drizzle practices

How this repo does it, and the public guide each choice follows. Each row is a convention, where it lives, and the upstream page that documents it.

- **Read the linked page before you build.** The link is the source of truth, not the row. If upstream has moved on, follow upstream and update the row.
- **Change the row with the code.** Adopting, dropping or changing a convention changes its row in the same commit.
- **No row without a link.** Where upstream is silent, the row says what the choice rests on instead.

## Schema flow

| Practice                                                                                                                                                                                                                                                                                              | Where                                                       | Upstream                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------ |
| **Codebase first, push.** The TypeScript schema is the source of truth and `drizzle-kit push` applies it. No migration files exist.                                                                                                                                                                   | `packages/db/src/drizzle-schema*.ts`, `pnpm db:push`        | [Migrations](https://orm.drizzle.team/docs/migrations)             |
| A production push prints its plan first (`push --explain`, a dry run) and applies only after a typed `yes`.                                                                                                                                                                                           | `packages/db` `push:remote`                                 | [drizzle-kit push](https://orm.drizzle.team/docs/drizzle-kit-push) |
| CI pushes to an empty database, then proves a second push would change nothing. Push has no history to diff, so idempotence is the check. The page documents the `--explain` flag only; the check calls the same dry run through the package's typed `drizzle-kit/cli` export and reads its `status`. | `packages/db/src/check-push.ts`, `.github/workflows/ci.yml` | [drizzle-kit push](https://orm.drizzle.team/docs/drizzle-kit-push) |

## Turso

| Practice                                                                                                                                                                                                                                                                                                                        | Where                                             | Upstream                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------- |
| The client is `@libsql/client` through `drizzle-orm/libsql/web`, the build for full-stack web frameworks, configured by `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. It connects over the network only (`http(s):`, `ws(s):`, `libsql:`); the page lists `file:` for the node build alone, so a `file:` URL does not work here. | `packages/db/src/drizzle-client.ts`               | [Connect: Turso](https://orm.drizzle.team/docs/connect-turso)             |
| `drizzle.config.ts` uses `dialect: "turso"` with the same two variables.                                                                                                                                                                                                                                                        | `packages/db/drizzle.config.ts`                   | [Get started: Turso](https://orm.drizzle.team/docs/get-started/turso-new) |
| The local database is the Turso CLI's libSQL server, `turso dev --db-file local.db` on `http://127.0.0.1:8080`, with no auth token.                                                                                                                                                                                             | `packages/db` `db` script, `scripts/bootstrap.ts` | [Turso: local development](https://docs.turso.tech/local-development)     |
