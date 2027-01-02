# AGENTS.md

**LoremLLM** mocks LLM responses: you write a mock as scenarios, run it locally or hosted, and it answers the OpenAI, Anthropic, AI SDK, eve and MCP formats instead of a real model. Or you store input/output pairs in a collection, and `/api/chat` replays the best semantic match. This is the one instruction file for every coding agent, meant to be run, not just read. Claude Code, Codex and the rest all load `AGENTS.md`. Don't add a `CLAUDE.md`: Claude Code then reads that file instead of this one.

One pnpm/Turbo monorepo: `apps/web` (Next.js App Router) on `packages/contract` (the oRPC contract) and `packages/service` (its implementation + better-auth), `packages/db` (Drizzle + Turso/libSQL), `packages/ui` (shadcn/Base UI), and the published npm packages: `packages/loremllm` (`loremllm`, the mock engine, local server and command), `packages/record` (`@loremllm/record`, the recorder behind `loremllm record`), `packages/test` (`@loremllm/test`, `mockLLM`, matchers and evals), `packages/openai` and `packages/anthropic` (the engine as a `fetch` for each SDK), `packages/ai-sdk` (`@loremllm/ai-sdk`, the AI SDK chat transport), `packages/eve` (`@loremllm/eve`, the eve mock server, built on ai-sdk's `mockResponse` types and its `./internal` helpers), `packages/mcp` (`@loremllm/mcp`, a fake MCP server over `loremllm`'s engine) and `packages/transport` (deprecated `@loremllm/transport`, a re-export shim of both).

## How we work

The same text in every kyh repo: change it in `kyh/init` first, then copy it out. A stricter rule
elsewhere in this repo wins.

- **Test what you changed, once, as you go.** Run the full `pnpm verify` once, before you push, not
  before each commit. Re-run a passing check only when a later change could affect it. Don't
  benchmark or compare old and new unless asked.
- **Go deeper where a mistake is costly**: a schema change or migration, auth, payments, a release,
  or a bug that is hard to reproduce. Check those as much as they need.
- **Do what was asked.** List other problems you notice at the end, and leave them alone.
- **When a request is unclear, pick a sensible default, say which, and keep going.** Ask first only
  when a wrong guess would be hard to undo.
- **Visual work gets a fresh reviewer.** Before you call it done, have a subagent that hasn't seen
  the work critique screenshots of it. Fix what it finds, in two rounds at most.

## Quickstart (headless)

```sh
pnpm install && pnpm bootstrap         # .env (.env.example, fresh BETTER_AUTH_SECRET), schema into a local SQLite file, seed
pnpm dev:web                           # http://localhost:3000
pnpm smoke                             # health → seeded sign-in → collection lifecycle over oRPC → dashboard render
```

Nothing else to install: the database is a local SQLite file (`packages/db/local.db`), opened in-process by the Node build of `@libsql/client`, so no server, Docker or `turso` CLI is involved and the stack comes up anywhere Node runs, a cloud sandbox included. Production keeps its `libsql://` URL and `TURSO_AUTH_TOKEN`. Bootstrap is idempotent. By hand, the steps are `cp .env.example .env` (set `BETTER_AUTH_SECRET`), `pnpm db:push`, `pnpm db:seed`. `pnpm bootstrap --dry-run` prints them; `SMOKE_URL` points `pnpm smoke` at a deployment.

`.env.example` copies cleanly as-is. Three notes on it:

- **`BETTER_AUTH_SECRET`** — any random string. Auth misbehaves without one.
- **`AI_GATEWAY_API_KEY`** — needed for any **embedding** through the Vercel AI Gateway (which needs the key _and_ a network): both **writing** an interaction (its input is embedded — `packages/service/src/interaction/embedding-service.ts`) and **semantically querying** one (`interaction.query` embeds the query text). So the `/api/chat` `type:"chat"` and `/api/eve` recipes below 500 without it. Without a key you can still sign in, browse, delete, make output-only edits, and use the `lorem`/`markdown` chat types — `pnpm db:seed` detects the missing key, seeds the account and an empty Demo collection, and tells you to re-run once you have one.
- **`TURSO_AUTH_TOKEN`** — only for a hosted database. Leave it commented out locally; a blank one reads as unset.

To reset the database, stop the app, `rm -f packages/db/local.db*`, then `pnpm db:push && pnpm db:seed`.

## Cloud sessions

The same text in every kyh repo: change it in `kyh/init` first, then copy it out.

Start cloud sessions, on this repo alone or in a project thread, on the "kyh" cloud environment; any
other sets nothing up. Its setup script installs dependencies, writes `.env` from each `.env.example`
with fresh secrets, adds the user Postgres runs as (sessions are root) and links the Vercel Blob
stores without a real key. It starts no process: carry on from the quickstart. Whatever else a cloud
session needs goes there, not in a `SessionStart` hook, which project threads never run.

An app with a Vercel Blob store names it in its `.env.example`: `BLOB_STORE_ID` and, commented out,
`VERCEL_PROJECT_ID`, `VERCEL_ORG_ID` and `VERCEL_GIT_REPO_SLUG` (this repo's name). They are ids, not
secrets. The setup script links every app that has all four, so a new store needs those lines and no
change to the environment. Cloud sessions then read and write the live store. The script skips ids
that name another repo, so a new repo made from `kyh/init` never writes to init's store: replace all
four values, or delete the lines. Never add them where this guide's own rules forbid it.

## Seeded login

```
dev@loremllm.local  (no password: sign in with an emailed code)
```

Created by `pnpm db:seed` (`scripts/seed.ts`) with a personal organization and a public `demo` collection of 11 interactions. It signs in through better-auth's email-code API (`auth.api.signInEmailOTP`), not a raw insert, so the organization is provisioned by the same hook production uses. Idempotent — re-run any time.

Sign-in is an emailed six-digit code (better-auth's `emailOTP`, five minutes, three tries); there are no passwords. Nothing needs an inbox: without `RESEND_API_KEY`, the dev server prints the code it would have emailed. `pnpm exec dotenv -e .env -- node scripts/sign-in-code.ts [email]` mints one straight into the database (`auth.api.createVerificationOTP`) without the server's output. Headless auth — exchange one for a session cookie and hand it to curl or a browser agent:

```sh
curl -s -i -X POST localhost:3000/api/auth/sign-in/email-otp \
  -H 'content-type: application/json' \
  -d "{\"email\":\"dev@loremllm.local\",\"otp\":\"$(pnpm exec dotenv -e .env -- node scripts/sign-in-code.ts)\"}" | grep -i set-cookie
```

`/api/auth/*` is rate-limited (`packages/service/src/auth/auth.ts` sets `window: 60, max: 10`), but better-auth applies a stricter built-in rule to the sign-in paths: **3 requests per 10s per IP** on any `/sign-in*`, `/sign-up*`, `/change-password*` or `/change-email*`, which overrides the configured value. A loop that signs in repeatedly gets 429s almost immediately — sign in once and reuse the cookie.

## Verify a change end-to-end

Static gate (mirrors `.github/workflows/ci.yml`, which also runs `pnpm build` — run before every push):

```sh
pnpm verify     # typecheck · lint · format · knip · test
```

CI's `smoke` job is the runtime gate: it runs `pnpm db:push` on a fresh database file, proves a second push would change nothing (`push:check`), runs `pnpm db:seed`, builds, starts `next start` and runs `pnpm smoke` against it, so it signs in with a code `scripts/sign-in-code.ts` mints in that database and needs no secret. The smoke also asserts the security headers on `/` and `/dashboard`, and that docs search (`/api/search`, fumadocs' `createFromSource`) finds a page. It creates a key and a hosted mock, calls it, and runs the built `loremllm` command against it.

`pnpm test` runs Node's built-in test runner (plain `node --test` in every workspace) over `packages/loremllm`, `packages/record`, `packages/test`, `packages/openai`, `packages/anthropic`, `packages/ai-sdk`, `packages/eve`, `packages/mcp`, `packages/contract`'s query-retry rule and surface parity helper, `packages/ui`'s OTP input state machine, `apps/web`'s `lib` helpers (`authFailureOf` included), the sign-in flow and dashboard form reducers and parsers, `/api/orpc` Origin check, `/api/chat` CORS, error types, payload parsing, markdown stream, `/api/eve` markdown parts and error codes, and query client, and `packages/service`: the env schema, the auth URL and client-IP options, auth schema, session cookie, `sendEmail`'s modes and `slugify`, plus the database suites (which middleware runs before input validation, the active-organization fallback, projects (invitations, what each role may do, leaving and deleting), command line logins, tenant scoping (every collection and interaction procedure refuses another organization's rows), who may query a private collection, the query rate limit, the vector search, the eve session store). Nothing else has tests. A green `verify` says nothing about the rest of `apps/web` or `packages/service` behaviour; exercise those at runtime.

The database suites run against a real libSQL database with the schema pushed, named by `TEST_TURSO_DATABASE_URL`. They empty every table of it before each test, so it must never be the dev one. The service `test` script defaults it to `packages/db/local.test.db` and pushes the schema first, so a plain `pnpm test` runs them, locally and in CI. Run the files outside that script without the variable and they report skipped; with `CI` set they fail rather than skip.

**Lint is a clean gate.** `oxlint.config.ts` extends the ultracite presets (`ultracite/oxlint/core`, `react`, `anti-slop`, `landmines`, with `next` scoped to `apps/web`); every rule is an error and `lint` fails on the first one. Landmines means:

- **No prose comments.** What survives is directives (`oxlint-disable…`), a single-line `// WARNING:` on a dangerous recurring footgun, and TSDoc on exported API (the published `@loremllm/*` packages keep their own). Rationale goes in the commit, or here when it is a decision.
- **No explicit return types.** Pin a contract with `satisfies` or a typed const (`const handler: StaticEveHandler = …; return handler;`). In the published packages, check that `pnpm -F @loremllm/ai-sdk -F @loremllm/eve build` emits the same `dist/*.d.ts` signatures: an inferred type can silently change the published API.
- **Tests use real implementations**: no module mocks, `mock.fn(impl)`, stubbed globals, stubbed queries or fake responses; spies only observe (`mock.method(console, "info")`, `mock.fn()`). No fixed sleeps: await the operation. Test files are `<subject>.test.ts` beside their subject, shared helpers are `src/test-support/<name>.test-utils.ts`, and a package declares explicit `exports`, never a `./*` → `./src/*` wildcard. A test that touches the database gates its suite with `{ skip: dbSuiteSkip }`, calls `resetDatabaseBeforeEach()` in it, inserts its rows through Drizzle (`test-support/organization.test-utils.ts`) and asserts on what comes back and what is stored. See the `practices-testing` skill.

The config adds to the presets: type assertions are banned outright (`as const` and `satisfies` remain; the preset's safety-comment rule is off because every assertion it would comment on is already an error), a `switch` over a union is exhaustive or has a `default`, relative and `#/` imports carry their extension, the package walls below are `no-restricted-imports`, `process.env` is read only in `env.ts` files, and `loremllm/*` (`scripts/lint/loremllm-plugin.ts`) holds the rules only this repo needs. A recurring review finding becomes a rule there, not a sentence here. Strictness (`denyWarnings`, `reportUnusedDisableDirectives`, `typeAware`) lives in the config's `options`, so `pnpm lint`, `lint:fix` and the editor agree. Lint is type-aware (run by the `tsrs` devDependency), so every file it reads must sit in a tsconfig: the published packages' tests and `packages/db/drizzle.config.ts` are typechecked for that reason. What each addition follows is in the `practices-tooling` skill. Sequential awaits are a recursive function or `for await`, never an `await` in a loop (`eachInOrder` in `packages/ai-sdk/src/shared.ts` streams chunks in order). Fix the code rather than adding an `oxlint-disable` comment; when a rule is genuinely wrong for a line, disable that line with a `-- reason`.

Evidence — drive the **real** UI against a running `pnpm dev:web` and keep what it showed:

```sh
pnpm e2e --list                # the feature map: each flow, its route and the files behind it
pnpm e2e collection-create     # or several names, or --all
```

Each flow starts signed in as the seeded user (or handles sign-in itself), runs, and writes `.evidence/<flow>/` (`before.png`, `after.png`, `a11y.txt`, `result.json` with the words it saw and any console errors). Touched a feature? Run its flow and cite the evidence in the PR; no flow covers it? Add one to `scripts/e2e/flows.ts`. Where playwright-core's own Chromium is missing, set `E2E_CHROMIUM` to a Chromium binary. Code sign-in allows three requests a minute, and locally every client shares that bucket: `--all` needs more, so `sign-in-mistyped`, its last flow, waits up to a minute for the window; the others don't, so wait a minute yourself after a smoke or an earlier run. Flows leave their collections and accounts in the local database. What each check proves, and which a PR needs, is in the `practices-development` skill.

Explore by hand with [agent-browser](https://github.com/vercel-labs/agent-browser), then turn what you checked into a flow. Agents working in parallel each pass their own `--session <name>`, or they share one browser. Locate by `snapshot -i` refs or `find role … --name`, never `find text`, which can match a hidden duplicate label. A background tab gets no animation frames, so menus won't open: `agent-browser tab keep live` fixes it.

The public API is curl-able without auth against a public collection:

```sh
# semantic match against the seeded collection (streams SSE)
curl -N -X POST localhost:3000/api/chat -H 'content-type: application/json' \
  -d '{"type":"chat","collectionId":"demo","messages":[{"role":"user","parts":[{"type":"text","text":"What is LoremLLM?"}]}]}'

# no collection needed: "markdown" replays a string, "lorem" generates filler
curl -N -X POST localhost:3000/api/chat -H 'content-type: application/json' \
  -d '{"type":"lorem","units":"words","count":1}'

# eve-protocol endpoint for the same collection
curl -X POST localhost:3000/api/eve/demo/eve/v1/session -H 'content-type: application/json' \
  -d '{"message":"What is LoremLLM?"}'
```

Don't stop at typecheck and tests — exercise the actual flow and observe the result.

## Another port

If you run the app on a non-default port, set `PORT` to match (`PORT=3011 next dev -p 3011`). The auth URL is derived from it (`packages/service/src/auth/app-url.ts`: `BETTER_AUTH_URL` when set, else the Vercel deployment's URL, else `http://localhost:$PORT`), and it feeds better-auth's trusted origins — a mismatch breaks sign-in and every other `/api/auth/*` call.

## Platform matrix

| Surface                                         | Command                         | Agent-verifiable at runtime?                                                        |
| ----------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------- |
| Web (Next.js)                                   | `pnpm dev:web`                  | **Yes** — `pnpm e2e`, `pnpm smoke`                                                  |
| `loremllm` (npm)                                | `pnpm -F loremllm test`         | **Yes** — node:test through the real OpenAI, Anthropic, AI SDK, eve and MCP clients |
| `@loremllm/record` (npm)                        | `pnpm -F @loremllm/record test` | **Yes** — node:test against a loopback provider and a spawned MCP server            |
| `@loremllm/mcp` (npm)                           | `pnpm -F @loremllm/mcp test`    | **Yes** — node:test; real MCP clients over stdio, HTTP and in memory                |
| `@loremllm/test` (npm)                          | `pnpm -F @loremllm/test test`   | **Yes** — node:test, which also starts Vitest and Jest on the matchers              |
| `@loremllm/openai`, `@loremllm/anthropic` (npm) | `pnpm -F @loremllm/openai test` | **Yes** — node:test through each SDK                                                |
| `@loremllm/ai-sdk` (npm)                        | `pnpm -F @loremllm/ai-sdk test` | **Yes** — node:test, no network                                                     |
| `@loremllm/eve` (npm)                           | `pnpm -F @loremllm/eve test`    | **Yes** — node:test; the eve client one uses a loopback server                      |
| Public API (`/api/chat`, eve)                   | `pnpm dev:web` + curl           | **Yes** — plain HTTP, no auth needed                                                |

There is no mobile, desktop, or extension target. Everything this repo ships can be checked headlessly.

## Surface parity

The same text in every kyh repo with more than one way in, up to the list of surfaces: change it in
`kyh/init` first, then copy it out.

- **A capability ships on every surface in the same change.** A surface is a way in to the product:
  an app, a command, a tool, an API, a published package. Adding, renaming or removing something, go
  through the list below and say in the PR what changed on each.
- **Define it once, in the contract**: input, output, permission, errors. A command and a tool for
  the same thing share its name and field names.
- **The words move too**: docs, skills, tool descriptions, `--help`, `/llms.txt`.
- **A gap needs its reason, in the surface's parity test.** The test fails on a capability the
  surface lacks, or has alone, without one. Fix a gap your change caused; report any other.

The surfaces here, each held to `@repo/contract` or to the others by its parity test (`git ls-files '*parity.test.ts'`):

- **The site's pages**: mocks, their requests, versions and keys; collections and interactions, which are managed here and nowhere else.
- **`/api/v1`**: mocks, requests and keys over REST. `REST_ROUTES` (`rest-routes.ts`) is the one table behind the route, `/openapi.json` and the docs check; each row calls one procedure.
- **`/m/<project>/<mock>`**: a hosted mock, answered by the `loremllm` engine, so a format works hosted once it works there. Whatever runs a definition's RegExps, schemas or placeholders goes through the engine's `guard`: `mock-mcp.test.ts` and `mock-host.test.ts` prove it for MCP and the model formats.
- **`/api/chat` and `/api/eve`**: ask a collection, from the same match (`findBestMatch`). `/api/chat` also streams lorem ipsum and Markdown. `openapi.test.ts` holds `/openapi.json` to `/api/chat`'s schema; the eve endpoint speaks eve's protocol and isn't in it.
- **`@loremllm/ai-sdk` and `@loremllm/eve`**: one `mockResponse` works in both. A message part only one can stream needs its reason in `packages/eve/src/surface-parity.test.ts`.
- **The words**: `apps/web/src/lib/docs-parity.test.ts` reads the docs, READMEs, home page, `/llms.txt`, prose pages and demo answers, and fails on a loremllm.com address nothing serves, a dead link, a `@loremllm/*` package or export that doesn't exist, an example request `/api/chat` refuses, and an API route, request field, error type or rate limit the docs miss or get wrong. It can't read a claim made in prose ("works with OpenAI"), so check those by hand.

- **`loremllm`**: every format it serves reads one `MockRequest` and writes one resolved reply (`src/wire/`), so a condition or a reply part works in all of them or says why not in `/docs/mocks`. The docs' tables are held to its builders, conditions, routes and headers by `docs-parity.test.ts`.

- **`@loremllm/test`**: `docs-parity.test.ts` holds its docs to `mockLLM`'s properties, the matchers, the eval options and the report.
- **MCP**: one `mcp` block works in `loremllm`'s `/mcp` route and in `@loremllm/mcp`, through the same `createMcpServer` (`packages/loremllm/src/mcp/`). It sits on the MCP SDK's low-level request handlers, because `McpServer.registerTool` turns every error into a tool result. The parity test holds `/docs/mocks/mcp` to its options, conditions and builders.

The OpenAI, Anthropic and MCP formats are served by `loremllm`, on the user's machine or hosted. Collections don't speak them.

## Stack

- **Runtime**: Node 26.x, pnpm 12.25.1
- **Framework**: Next.js, React
- **API**: oRPC, Zod
- **Auth**: better-auth
- **DB**: Drizzle ORM, Turso/libSQL
- **AI**: Vercel AI SDK (ai package)
- **Styling**: Tailwind CSS v4
- **Testing**: node:test (`node --test`; Node runs `.ts` natively, no tsx or loader)

## Structure

- `apps/web` - Next.js app (main product)
- `packages/contract` - oRPC contract: zod inputs and output types, shared by server and clients
- `packages/service` - oRPC implementation of the contract + better-auth
- `packages/db` - Drizzle ORM + Turso/libSQL
- `packages/loremllm` - Published npm package (loremllm): mocks as scenarios, the engine that answers with them, the local server and the command
- `packages/record` - Published npm package (@loremllm/record): records LLM and MCP traffic and replays it. Knows nothing of mocks: `packages/loremllm/src/recorded` turns recordings into scenarios
- `packages/test` - Published npm package (@loremllm/test): `mockLLM`, matchers for Vitest and Jest, `defineEval`. `loremllm eval` runs whatever an eval file exports with a `run`, so the command never imports this package
- `packages/openai`, `packages/anthropic` - Published npm packages: `createMockEngine` as a `fetch` for each SDK
- `packages/ai-sdk` - Published npm package (@loremllm/ai-sdk): static chat transport for the AI SDK
- `packages/eve` - Published npm package (@loremllm/eve): static eve-protocol mock server (depends on ai-sdk)
- `packages/mcp` - Published npm package (@loremllm/mcp): a fake MCP server over stdio, HTTP or in memory (depends on loremllm)
- `packages/transport` - Deprecated `@loremllm/transport`: re-exports ai-sdk + eve, no source of its own
- `packages/ui` - Shared React components (shadcn-based)
- `.agents/skills/` - `practices-*` skills: which upstream practice each convention follows, with the link

### Contract-first API

`@repo/contract` is the single source of truth: each feature has `<f>-schema.ts` (zod inputs) and `<f>-contract.ts` (built on `publicBase` / `protectedBase` / `organizationBase` from `base.ts`), registered in `src/index.ts`. Outputs are `type<T>()`: compile-time types (built from `@repo/db` row types where a handler returns rows), never validated at runtime. `@repo/service` implements it with `os = implement(contract)` — org-scoped: `const scoped = os.<f>.use(requireSession).use(requireActiveOrganization); export const <f>Router = { <proc>: scoped.<proc>.handler(...) }`; session-only: `os.<f>.use(requireSession)` (see `organization-router.ts`); public procedures implement `os.<f>.<proc>` directly (`interaction.query`, `waitlist.join`). Mount in `root-router.ts`; `os.router` fails to compile if a procedure is missing or mistyped. Implementer-level `.use` runs before input validation (anonymous → UNAUTHORIZED, no organization → FORBIDDEN); procedure-level `.use` runs after. `requireActiveOrganization` takes the organization from the session, never from input. Feature routers stay plain objects — `os.<f>.router()` re-applies implementer middleware, so it would run twice. Clients type against `ContractClient` / `RouterInputs` / `RouterOutputs` from `@repo/contract`; only server code (route handlers, RSC, scripts) imports `@repo/service`, and only `@repo/service` talks to the database (`@repo/contract` imports row types from `@repo/db`, nothing else). Layout follows oRPC's Hybrid monorepo recipe. The RPC route exports `POST` alone. Queries retry through `shouldRetryQuery` (`@repo/contract/client/query-retry`), which never retries an answer the server would repeat; the browser oRPC link throws on the server rather than fetching the app over HTTP, so a query a client component needs during server rendering is `prefetch`ed in its page (`#/orpc/server.tsx`).

## Rules that matter

- **Mutations go through oRPC or the better-auth client — never Next Server Actions** (lint-enforced). The better-auth client throws on failure (set once, in `apps/web/src/lib/auth-client.ts`), so wrap a call in a TanStack mutation and show `authFailureOf(error).message`.
- **Every `useMutation` declares its own `onSuccess` invalidation.** There is no global `MutationCache` net (`apps/web/src/orpc/query-client.ts`), so a mutation added without one leaves stale UI. Invalidate the router key you affected (`orpc.collection.key()` — a partial-match prefix covering every `collection.*` query) unless you can name the single procedure that moved; an interaction write also bumps its collection's `updatedAt`, and the sidebar is ordered by it.
- **Follow the upstream guide, and record it.** A convention here follows a tool's own documented practice. The `practices-*` skills (`.agents/skills/`, one per area: tooling, drizzle, better-auth, orpc, nextjs, ui, testing, development) say how this repo does each thing and link the public page it follows; they load when you work in that area. Read the linked page before building, since the link is the source of truth. Adding or changing a convention means adding or changing its row in the same commit. No row without a link.
- **No `any`, no non-null `!`, no `as`.** Lint bans type assertions outright (`as const` and `satisfies` remain). Kebab-case filenames. Make illegal states unrepresentable.
- **Package walls are lint-enforced.** `apps/web` and `packages/ui` never import `@repo/db`; `packages/ui` never imports `@repo/service`. Database access from the web app goes through an oRPC procedure or a `@repo/service` export (`@repo/service/eve/eve-session-store`).
- **Scripts live in the root `scripts/`.** One stays in its workspace only when it is a step of that workspace's own command, or runs on its code and packages.
- **Node runs the TypeScript.** Every script and test runs on plain `node` (`node file.ts`, `node --test`): no tsx, no loader, no build step. Type stripping resolves nothing for you, so an import names the file: relative and `#/` imports carry `.ts`/`.tsx` in every workspace (`import/extensions` enforces it; `tsrs` too in the `NodeNext` workspaces), and in the workspaces Node runs syntax must be erasable (no enums, no parameter properties; `apps/web` sets `erasableSyntaxOnly` too). A package with no `exports` map needs its file path where Node loads a value from it: `NextRequest` from `next/server.js` in `api/orpc/[[...rest]]/route.test.ts`; a type-only import is erased, so it stays `next/server`.
- **`#/` subpath imports, never tsconfig `paths`.** An alias is `"#/*": "./src/*"` in the workspace's `package.json` `imports` (`apps/web`, `packages/ui`); code imports `#/lib/foo.ts`, `#/components/x.tsx`. Node, TypeScript, Turbopack, knip and the shadcn CLI all read that one map. Code in another workspace goes through that package's `exports` (`@repo/ui/components/button`, `@loremllm/eve`). The published packages export `dist`, so `apps/web`'s `dev` depends on `^build` and `turbo watch` rebuilds them on change. `#/` needs Node 24.14 / 25.4+ and TypeScript 6.0+ ([Node: subpath imports](https://nodejs.org/api/packages.html#subpath-imports), [shadcn: package imports](https://ui.shadcn.com/docs/package-imports)).
- **JSX stays out of Node-run paths.** Node runs no `.tsx`. A test imports only `.ts` modules, so logic a component needs lives in a `.ts` beside it (`apps/web/src/orpc/browser.ts` holds the RPC link; `react.tsx` only the provider). Nothing renders a component under test, so no app test needs vitest; add it, beside `node:test`, only for a test that must. `packages/test` has vitest and jest to prove its matchers load in both.
- **The schema is pushed, never migrated.** `packages/db/src/drizzle-schema*.ts` is the source of truth and `drizzle-kit push` applies it; there are no migration files. `pnpm db:push-remote` prints the plan and waits for a typed `yes`, `seed:remote` asks the same way, and agents are denied both (`.claude/settings.json` denies any `*:remote` script and anything naming `.env.production*`). CI proves a second push is a no-op (`push:check`).
- **knip is a gate.** `pnpm knip` (in `verify` and CI) fails on an unused file, export or dependency. Entry-file exports are checked too (`includeEntryExports`), so an export meant for code the project has yet to write carries `@public` in its TSDoc (`RouterInputs`); the published packages and the shadcn components in `packages/ui` opt out, since their entry exports are their public API.
- **Page, layout and route props are Next's generated globals** (`PageProps<"/route">`, `LayoutProps<"/route">`, `RouteContext<"/route">`), written by `next typegen`; turbo runs it as `generate` before `typecheck`. `next.config.ts` sends the security headers on every path.
- **Every public query is rate limited.** `interaction.query` embeds its text through the AI Gateway on each call (`/api/chat` `type:"chat"`, `/api/eve`, `/api/orpc`), so `enforceRateLimit` caps it at 600 calls a minute per organization (a "project" in the docs) in better-auth's `rate_limit` table, one count (`enforceProjectRateLimit`) shared with its hosted mocks and `/api/v1`; over the cap it fails `TOO_MANY_REQUESTS` (429), and `/api/chat` and `/api/eve` add the documented `loremllm-limit` and `Retry-After` headers (`apps/web/src/lib/platform-limit.ts`). It counts only after the access check, so a caller refused a private collection spends none of its owner's limit. The 6,000 the docs give Team waits for plans: nothing records one yet. A new procedure that spends money calls the same helper.
- **A hosted mock runs a stranger's definition.** Everything the engine evaluates for one (RegExps, placeholders) goes through `guard` (`packages/service/src/mock/guard.ts`, a `node:vm` timeout), and `mock-host.ts` caps the body, the reply's length in time and what a placeholder can grow to. A new thing the engine evaluates or waits on needs the same. Headers that carry credentials or the caller's IP address are dropped before a request is logged.
- **Who may do what is `can(permission)`** (`packages/service/src/access/permissions.ts`), for a session's role and a key's scopes alike. A mock procedure names its permission and never reads the role. Only a key's SHA-256 is stored, and a key can't create one with scopes it lacks.
- **The public API's CORS is a wildcard without credentials.** `/api/chat` answers every origin with `Access-Control-Allow-Origin: *` and never `Access-Control-Allow-Credentials`: its `chat` type reads a private collection for a signed-in member, so an echoed origin would hand that to any site. `/api/orpc` sends no CORS headers at all.
- **Roles are checked per procedure, with `can(permission)`** (`packages/service/src/access/permissions.ts` maps the four roles and a key's scopes to permissions). A procedure that writes needs one: `requireActiveOrganization` alone lets a viewer through. Members and projects change through better-auth's own endpoints, which any signed-in user can call directly, so their rules live in `packages/service/src/auth/project-options.ts` and never only in a page. Pages hide what a role can't do with `useCan`.
- **Org scoping lives in `requireActiveOrganization`** (the session's active organization), not in input schemas — don't re-declare it as procedure input.
- **`cacheComponents` and `partialPrefetching` are on** (`apps/web/next.config.ts`): a `<Link>` prefetches its route's static App Shell. Request data (the session, `searchParams`, `connection()`) is read only inside `<Suspense>` — `(app)/layout.tsx` checks the session there (the real gate); `src/proxy.ts` first 307s a `/dashboard` request with no session cookie to `/auth/login?next=…` (optimistic, cookie presence only). No route segment config (`dynamic`, `revalidate`); cache static output with `"use cache"`.
- **The legal pages are claims about the code.** `/privacy` and `/terms` (`apps/web/src/lib/agent/site-pages.ts`) follow General Legal's templates (GDPR-enhanced privacy policy, website terms of use, JAMS arbitration) with each clause resolved to what this product does: a change to what the code collects, stores or sends changes the copy in the same commit.
- **Env is read only in `env.ts` files** (lint-enforced), one per runtime: `packages/service/src`, `packages/db/src`, `apps/web/src/lib`, `scripts`, and the test variables in `packages/service/src/test-support`. A blank value reads as unset. The server's is `packages/service/src/env.ts`: a new key goes in its schema, `turbo.json` `globalEnv` and `.env.example` together, or `env.test.ts` fails. A missing key disables its feature rather than crashing boot. Without `RESEND_API_KEY`, mail is logged, sign-in codes included, outside production only; a production deployment sends and logs nothing, warns once at boot, and refuses sign-in by email code up front, so nobody can sign in (`packages/service/src/email/send-email.ts`): a live code in production logs would hand the account to anyone who reads them. Turbo runs in strict env mode and strips a variable `turbo.json` does not list.

## Commands

```bash
pnpm bootstrap        # First run: .env, schema into packages/db/local.db, seed (idempotent)
pnpm verify           # typecheck + lint + format + knip + test — the gate CI runs, then pnpm build
pnpm smoke            # Drive a running app end-to-end (SMOKE_URL for a deployment; CI runs it)
pnpm e2e <flow>     # Drive a feature in Chromium; evidence in .evidence/ (--list, --all)
pnpm dev              # Start all (studio, app)
pnpm dev:web          # Web app only -> http://localhost:3000
pnpm build            # Build all
pnpm lint             # oxlint: ultracite presets + landmines (Lint is a clean gate, above)
pnpm lint --type-check # the same plus type errors: the quick check while editing; run typecheck once on a fresh clone first
pnpm lint:fix         # oxlint --fix
pnpm format           # oxfmt --check
pnpm format:fix       # oxfmt --write
pnpm typecheck        # tsrs, after turbo's generate (next typegen)
pnpm knip             # Unused files, exports and dependencies
pnpm test             # node:test in every workspace; the database suites run on
                      # packages/db/local.test.db (or TEST_TURSO_DATABASE_URL)
pnpm db:push          # Push DB schema locally
pnpm db:seed          # Seed local DB -> dev@loremllm.local (sign-in is an emailed code)
pnpm db:push-remote   # Print the plan for production, apply after a typed yes (denied to agents)
```

### Package-specific

```bash
pnpm -F db studio     # Drizzle Studio
pnpm -F @repo/db push:check   # Fail unless a second push would change nothing
pnpm -F @repo/db push:test    # Push the schema to TEST_TURSO_DATABASE_URL (the service test script does this)
```

## Map

- `apps/web` · `packages/{contract,service,db,loremllm,test,openai,anthropic,ai-sdk,eve,transport,ui}`
- `.agents/skills/practices-*` — the upstream practice behind each convention, with its link
- `packages/service/src/env.ts` — server env · `packages/service/src/auth/app-url.ts` — the auth URL · `packages/service/src/auth/client-ip.ts` — which client IP better-auth's rate limiter trusts · `packages/service/src/rate-limit/rate-limit.ts` — the app's own limiter
- `packages/service/src/auth/auth.ts` — auth config, org provisioning hook, rate limit (stored in the database, `rate_limit`, because in-memory counters multiply across serverless instances and reset on deploy); the session cookie's `SameSite=Lax` is only `/api/orpc`'s cross-**site** defense
- `apps/web/src/app/api/orpc/[[...rest]]/route.ts` — the other half: an `Origin` check, because `SameSite` keys on site, so a sibling subdomain's form POST rides the session cookie in
- `apps/web/src/app/m/` — hosted mocks: `answerMockRequest` (`packages/service/src/mock/mock-host.ts`) · `apps/web/src/app/api/v1/` — the REST API · `packages/service/src/{mock,api-key,access}/` — the definition store and versions, the request log, keys, permissions
- `packages/contract/src` — the API contract: inputs, output types, procedure bases · `packages/service/src/orpc.ts` — its implementer, session and org-resolution middleware
- `packages/db/src/drizzle-schema.ts` — app tables (collections, interactions, vectors, mocks with their versions, requests and conversations, API keys) · `drizzle-relations.ts` — the `db.query` graph over the app and auth schemas
- `scripts/seed.ts` — the seed · `scripts/interactions/` — its markdown fixtures
- `apps/web/scripts/og-video.ts` — records the home page's og:video from `scripts/og-video/scene.html` (the ASCII wordmark scrambling into place: a built scene, not the running app) into `apps/web/public/og/`; run by hand with `pnpm -F @repo/web og:video`, never by `verify` or the build
- `packages/service/src/test-support/` — the database-suite gate and reset, and the Drizzle fixtures
- `docs/` — design notes · `.github/workflows/ci.yml` — the gate `pnpm verify` mirrors, plus `pnpm build`
