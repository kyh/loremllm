# Platform plan

What LoremLLM could become: mocks with scenarios, served behind OpenAI, Anthropic, MCP and AI SDK compatible endpoints, with a command line, a local server and a test package.

**None of this exists unless the site's docs (`apps/web/content/docs`) say so.** These pages were written as if it did, to work as a build plan, and were live on the site until December 2026. They moved here so the public docs describe only what runs.

Built so far: scenarios, replies, routing, the local server and the `init`, `dev`, `test`, `route`, `eval`, `record` and `promote` commands, in `packages/loremllm` (`/docs/mocks`), `mockModel` and `mockTransport` in `loremllm/ai-sdk`, `mockEveHandler` in `loremllm/eve`, and `@loremllm/test`, `@loremllm/openai` and `@loremllm/anthropic`. The recorder is in `packages/record` (`/docs/mocks/recording`). Hosted mocks are built too: keys, versions, the REST API, the dashboard, teams and the `login`, `push`, `pull`, `logs` and `keys` commands. MCP servers are built (`/docs/mocks/mcp`, `/docs/packages/mcp`), and hosted mocks serve them. The pages here may still describe parts of what's built.

When you build a part of it, write that part's page in `apps/web/content/docs` from the code, and delete it here. `apps/web/src/lib/docs-parity.test.ts` checks the public docs against the code. It doesn't read this folder.
