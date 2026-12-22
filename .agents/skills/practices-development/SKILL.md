---
name: practices-development
description: How this repo expects work to be done and proved (which tooling lives with the developer, which lives in the repo, and what counts as proof a change works). Use before verifying a change end to end, writing a PR's evidence, or adding agent tooling to the repo.
---

# Development practices

How this repo does it, and where each choice is documented. This file is a pointer: install steps, flags and usage live at the linked source, which stays current. Read them there; don't copy them here.

- **Read the linked page before you build.** The link is the source of truth, not the row. If upstream has moved on, follow upstream and update the row.
- **Change the row with the code.** Adopting, dropping or changing a convention changes its row in the same commit.
- **No row without a link.** Where upstream is silent, the row points at the file the choice rests on.

## The repo's tooling and the developer's

| Practice                                                                                                                                                                                                                                                            | Where                                                              | Upstream                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| The repo commits only what every contributor needs: the `practices-*` skills, the `release` skill, its own scripts and agent settings. Workflow skills and the browser agent are each developer's choice: install them at user level, never into `.agents/skills/`. | `.agents/skills/`, `.claude/skills/` (links to it, plus `release`) | [skills CLI](https://github.com/vercel-labs/skills)           |
| Recommended: Matt Pocock's engineering skills, for planning, TDD, debugging and review. Install per its README, at user level.                                                                                                                                      | user level                                                         | [mattpocock/skills](https://github.com/mattpocock/skills)     |
| Recommended: a browser agent for exploring the running app by hand, agent-browser by default; any works. Install and drive it per its own docs. Exploring finds a problem; a `pnpm e2e` flow tests the fix.                                                         | user level                                                         | [agent-browser](https://github.com/vercel-labs/agent-browser) |

## What counts as proof

There are three kinds of test, the same in every kyh repo:

- **Unit** (`pnpm test`, part of `pnpm verify`): plain `node --test` on the code itself, with no app running. CI runs it.
- **Smoke** (`pnpm smoke`): a plain Node script that calls the running app over HTTP, with no browser. CI runs it.
- **End-to-end** (`pnpm e2e`): Playwright drives the running app in a browser and saves screenshots. It is run by hand, never in CI.

Each answers a different question; a PR passes the ones its change reaches.

| Practice                                                                                                                                                                                                                             | Where                                                                | Upstream                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm verify` passes before every push: the static CI gate. CI's `ci` job also runs `pnpm build`.                                                                                                                                    | `package.json` `verify`, `.github/workflows/ci.yml`                  | [Turborepo: running tasks](https://turborepo.dev/docs/crafting-your-repository/running-tasks)           |
| `pnpm smoke` passes against a running server: the runtime CI gate, over HTTP with no browser.                                                                                                                                        | `scripts/smoke.ts`, `.github/workflows/ci.yml`                       | [Node.js: fetch](https://nodejs.org/api/globals.html#fetch)                                             |
| A change a user can see is tested end to end with `pnpm e2e <flow>`, and the PR cites `.evidence/<flow>/`. No flow covers it: add one. It runs locally, not in CI.                                                                   | `scripts/e2e/`                                                       | [Playwright Library](https://playwright.dev/docs/library)                                               |
| Adding a mock response and replaying it embed text through the AI Gateway, so they have no flow. Prove them by hand with `AI_GATEWAY_API_KEY` set (the curl recipes in `AGENTS.md`); without a key, the PR says that went unchecked. | `packages/service/src/interaction/embedding-service.ts`, `AGENTS.md` | [AI Gateway: authentication](https://vercel.com/docs/ai-gateway/authentication-and-byok/authentication) |
| The published packages (`@loremllm/ai-sdk`, `@loremllm/eve`) are proved by their own tests, with no network.                                                                                                                         | `packages/ai-sdk`, `packages/eve`                                    | [Node.js test runner](https://nodejs.org/api/test.html)                                                 |
