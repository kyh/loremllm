---
name: release
description: Bump, changelog and tag the published `loremllm` and `@loremllm/*` npm packages so CI publishes them (`loremllm`, `@loremllm/ai-sdk`, `@loremllm/anthropic`, `@loremllm/eve`, `@loremllm/mcp`, `@loremllm/openai`, `@loremllm/record`, `@loremllm/test`, deprecated `@loremllm/transport`). Skips packages with no changes since their last release. Args optional: package and bump type, e.g. "release ai-sdk minor", "release eve patch".
disable-model-invocation: true
allowed-tools: Bash(git *) Bash(gh run *) Bash(npm *) Bash(pnpm *) Bash(turbo *) Read Edit Write
---

# Release

Cut a new npm version of one or more publishable packages. A pushed tag publishes (`.github/workflows/publish.yml`, over npm trusted publishing: no token, provenance attached); this skill never runs `npm publish`.

| Package               | Dir                  | Notes                                                                  |
| --------------------- | -------------------- | ---------------------------------------------------------------------- |
| `@loremllm/ai-sdk`    | `packages/ai-sdk`    | AI SDK `StaticChatTransport`. Release first.                           |
| `@loremllm/eve`       | `packages/eve`       | Depends on `@loremllm/ai-sdk` (`workspace:^`). Release after.          |
| `@loremllm/record`    | `packages/record`    | The recorder. Depends on none of the others.                           |
| `loremllm`            | `packages/loremllm`  | Depends on `@loremllm/eve` and `@loremllm/record`. Release after both. |
| `@loremllm/anthropic` | `packages/anthropic` | Depends on `loremllm` (`workspace:^`). Release after it.               |
| `@loremllm/mcp`       | `packages/mcp`       | Depends on `loremllm` (`workspace:^`). Release after it.               |
| `@loremllm/openai`    | `packages/openai`    | Depends on `loremllm` (`workspace:^`). Release after it.               |
| `@loremllm/test`      | `packages/test`      | Depends on `loremllm` (`workspace:^`). Release after it.               |
| `@loremllm/transport` | `packages/transport` | Deprecated re-export shim of both. See "Deprecation" below.            |

Below, `<pkg>` is the npm name and `<dir>` its directory. Run steps 1–7 once per package, in table order. When `eve` changes depend on unreleased `ai-sdk` changes, release `ai-sdk` too. `pnpm pack` rewrites `workspace:^` to the local version, so the dependency must be published first: push `ai-sdk`'s tag and wait for its run to go green before pushing `eve`'s.

## Context

- Run every command from the repository root.
- Publishable packages: the table above (everything else — `@repo/contract`, `@repo/db`, `@repo/service`, `@repo/ui`, `@repo/web` — is private).
- Public (`publishConfig.access: "public"`). Built by `tsc` to `dist/`. Tag scheme: `<pkg>@<version>`.
- Change detection path: `<dir>`.
- Current branch: !`git -C "${CLAUDE_PROJECT_DIR}" rev-parse --abbrev-ref HEAD`
- Working tree: !`git -C "${CLAUDE_PROJECT_DIR}" status --short`

## Arguments

Parse from the user message:

- Package(s): `loremllm`, `ai-sdk`, `anthropic`, `eve`, `mcp`, `openai`, `record`, `test`, `transport`, or `all`. Default: every package with changes since its last tag.
- Bump type: `patch`, `minor`, `major`. Default `patch`.
- `--force` to release even with no changes since the last tag.

If ambiguous, ask in one short sentence before proceeding.

## Process

### 1. Preflight

Run in parallel:

- `git status --porcelain` — if dirty in unrelated files, surface and ask whether to proceed.
- `git fetch origin main && git status -sb` — must be on `main`, level with `origin/main`. CI refuses a tag on a commit that is not on main.
- `npm view <pkg> version` — current published.
- Last tag + changes:
  ```
  LAST=$(git tag --list '<pkg>@*' --sort=-v:refname | head -1)
  git log --oneline ${LAST:+$LAST..}HEAD -- <dir>
  ```
  If empty and `--force` was not passed, skip that package and say so.
  First publish (`npm view` 404s, no tag): CI cannot do it, since npm only trusts a publisher for a package that exists. Stop and tell the user to publish that first version by hand (`npm login`, then `pnpm turbo run build --filter=<pkg> && cd <dir> && pnpm publish --access public`) and add the trusted publisher, then run this skill for the next version.

### 2. Bump

Edit `version` in `<dir>/package.json`. Keep semver. If the published `latest` is ahead of the local file, use it as the floor and bump from there. A prerelease version (`0.9.0-beta.1`) publishes under the `next` dist-tag.

### 3. Changelog

Prepend an entry to `<dir>/CHANGELOG.md` (create if missing). Source bullets from `git log --pretty='- %s' ${LAST:+$LAST..}HEAD -- <dir>`, dropping merge commits, prior `release:` commits, and pure dep bumps. Format:

```markdown
# Changelog

## <new-version> — <YYYY-MM-DD>

- <commit subject>
```

Terse bullets — sacrifice grammar for concision. If unsure, show the proposed entry before writing.

### 4. Build check

`pnpm install`, then `pnpm turbo run build --filter=<pkg>` and check `<dir>/dist/` is non-empty, so a broken build stops here. CI builds again from the tag; nothing local ships.

### 5. Commit, push, tag

Chain with `&&` so a failed commit or push is never followed by a tag:

```
git add <dir>/package.json <dir>/CHANGELOG.md &&
git commit -m "release: <pkg>@<version>" &&
git push origin main &&
git tag -a '<pkg>@<version>' -m '<pkg>@<version>' &&
git push origin '<pkg>@<version>'
```

One tag per `git push`: GitHub starts no run when more than three tags arrive in one push. git accepts `@` in tag names.

### 6. Watch and verify

`gh run list --workflow publish.yml --limit 3`, then `gh run watch <id> --exit-status`. Once green, `npm view <pkg> dist-tags` must show the new version; retry once after `sleep 5` before flagging.

A red run publishes nothing. If the cause is in CI or on npm (a missing trusted publisher), fix it and `gh run rerun <id>`; a version already on npm is skipped. If the cause is in the release commit, delete the tag (`git push origin :refs/tags/<tag> && git tag -d <tag>`), fix on main, and tag again.

A package npm has never seen can't be published by CI: a trusted publisher can only be set on a package that exists. The owner publishes a placeholder `0.0.0` of each new name by hand, runs the `npm trust` command below for each, and the first tag follows within two days, before the unused trust expires.

`npm error code ENEEDAUTH` at Publish means the package's trusted publisher is missing or expired (a trust config no publish has used expires). Only the owner can re-create it, with 2FA: hand them `npx -y npm@latest trust github <name> --repo kyh/loremllm --file publish.yml --allow-publish -y`, then `gh run rerun <id>`.

### 7. Report

```
Released: <pkg>@X.Y.Z (tag: <pkg>@X.Y.Z, run: <url>)   # one line per package
Commit: <sha> (pushed to origin/main)
```

If anything failed, lead with the failure and the exact state (committed? pushed? tagged? run green? on npm?).

## Deprecation (`@loremllm/transport`)

The last `@loremllm/transport` release is a `minor` (0.8.0) that re-exports `@loremllm/ai-sdk` and `@loremllm/eve`, published after both. Then, once, and only with the user's go-ahead (it shows on every install):

```
npm deprecate @loremllm/transport "Split into @loremllm/ai-sdk and @loremllm/eve. Same API, new import paths."
```

Don't release `transport` again unless the user asks.

## Rules

- Only CI publishes, bar a package's very first version. The packages trust `publish.yml` alone, and a local publish carries no provenance.
- A tag whose run published is final: never move or delete it. If the release was wrong, cut the next patch.
- Never `--force` push or amend prior release commits.
- Skip-if-unchanged is the default; pass `--force` to override.
- Bootstrap: if no prior tag exists, treat all history as the changes, capping changelog bullets at the last 20 commits.
