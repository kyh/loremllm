# LoremLLM

LoremLLM is a collection of tools that help developers mock LLM responses. aka worlds most overengineered lorem ipsum generator.

## When to Use LoremLLM

- **Development/Prototyping** - Build AI-powered UIs before your backend is ready
- **Testing** - Create consistent test cases and validate edge cases
- **Demos** - Control exactly what's shown to stakeholders or customers
- **Learning** - Teach AI concepts without incurring API costs
- **Offline Development** - Work without internet access, with the npm packages

## Packages

- [**`loremllm`**](./packages/loremllm/README.md) - A fake model you define in code: scenarios, weighted results, tool calls and failures, served in OpenAI, Anthropic, AI SDK, eve and MCP formats. Includes the `loremllm` command and a local server.
- [**`@loremllm/record`**](./packages/record/README.md) - Records what a real model or MCP server answers, and replays it without a key or a network. `loremllm record` runs a whole command through it.
- [**`@loremllm/test`**](./packages/test/README.md) - Script a fake model inside a test, assert on what your agent did, and run evals with no model spend. Matchers for Vitest and Jest.
- [**`@loremllm/openai`**](./packages/openai/README.md) and [**`@loremllm/anthropic`**](./packages/anthropic/README.md) - A mock as a `fetch` for either SDK, in your own process.
- [**`@loremllm/ai-sdk`**](./packages/ai-sdk/README.md) - Transport implementation for the [Vercel AI SDK UI layer](https://v6.ai-sdk.dev/docs/ai-sdk-ui/transport). Allows you to mock AI interactions directly in your frontend React components.
- [**`@loremllm/eve`**](./packages/eve/README.md) - Static mock server for the [eve agent framework](https://eve.dev): the same scripted responses, served over eve's session + stream protocol.
- [**`@loremllm/mcp`**](./packages/mcp/README.md) - A fake MCP server for tests: scripted tools, resources and prompts, over stdio, HTTP or in memory.
- [`@loremllm/transport`](./packages/transport/README.md) - Deprecated. Re-exports `@loremllm/ai-sdk` and `@loremllm/eve`.

- [**`@repo/web`**](./apps/web) - [loremllm.com](https://www.loremllm.com) application that provides:
  - Web UI for managing collections of LLM interactions
  - REST API endpoints (`/api/chat`) for:
    - Chat queries with semantic search matching
    - Markdown parsing
    - Lorem Ipsum generation

## Features

- ✨ **Create collections of mock interactions** - Organize your mock responses into reusable collections
- 🎯 **Define specific input/output pairs** - Map user queries to exact responses
- 🔄 **Semantic search matching** - Automatically match similar queries using embeddings
- 🎚️ **Match thresholds** - Optionally 404 instead of replying when no mock is similar enough
- 🚀 **Two endpoints per collection** - One for the Vercel AI SDK, one for the eve agent framework
- 💰 **Save costs** - Eliminate API costs during development and testing
- 🧪 **Perfect for testing** - Get consistent, predictable responses for your test suites
- 📚 **Ideal for demos** - Control exactly what's shown in product demonstrations

## API

`POST https://www.loremllm.com/api/chat` with a JSON body. Set `type` explicitly — untyped bodies fall back to shape inference for backwards compatibility.

```jsonc
// Query a public collection (streams an AI SDK UI message response)
{ "type": "chat", "collectionId": "<publicId>", "messages": [{ "role": "user", "parts": [{ "type": "text", "text": "Hello" }] }] }

// Stream markdown back as-is
{ "type": "markdown", "markdown": "# Hello" }

// Generate lorem ipsum
{ "type": "lorem", "units": "sentences", "count": 3 }
```

Responses stream in the [AI SDK UI message format](https://v6.ai-sdk.dev/docs/ai-sdk-ui/transport), so `useChat` works out of the box. Chat responses include the matched interaction's id, title, and similarity as message metadata. Errors are `application/problem+json` (RFC 9457) with meaningful status codes: `400` invalid payload, `403` private collection, `404` unknown collection or no match above the collection's similarity threshold, `429` too many questions. Full contract: [`/openapi.json`](https://www.loremllm.com/openapi.json) and [`/docs`](https://www.loremllm.com/docs).

## Releasing

npm packages (`loremllm`, `@loremllm/ai-sdk`, `@loremllm/anthropic`, `@loremllm/eve`, `@loremllm/openai`, `@loremllm/record`, `@loremllm/test`, `@loremllm/mcp`, `@loremllm/transport`) publish from CI only, over npm trusted publishing: no token, provenance attached. Never `npm publish` from a machine. The `release` skill (`.claude/skills/release/SKILL.md`) runs these steps:

1. Bump `version` and the package's `CHANGELOG.md` in a PR, and merge it to `main`.
2. Tag that commit `<npm name>@<version>` and push the tag. Push **one tag per `git push`**: GitHub starts no run when more than three tags arrive at once.
3. `.github/workflows/publish.yml` checks the tag matches `package.json` on `main`, builds and publishes. A version already on npm is skipped, so a failed run can be re-run.
4. Check `npm view <name> dist-tags` shows the new version.

Each package trusts `kyh/loremllm`'s `publish.yml`. A trust config no publish has used expires, and a run then fails with `ENEEDAUTH`. Re-create it (the package owner, with 2FA) and re-run the failed run:

```sh
npx -y npm@latest trust github <name> --repo kyh/loremllm --file publish.yml --allow-publish -y
```

## License

See [LICENSE](./LICENSE) for details.
