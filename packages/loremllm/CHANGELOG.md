# Changelog

## 0.2.0

- `login`, `push`, `pull`, `logs` and `keys create` work with mocks hosted on loremllm.com
- Mocks as MCP servers: an `mcp` block with tools, resources and prompts, served at `/mcp`
- `watchMcp`, an engine option that tells MCP clients when the mock's lists change
- `toolError`, `image` and `resourceLink`
- `scenarios` can be left out of a mock that is only an MCP server

## 0.1.0

- Mocks as scenarios, served in OpenAI, Anthropic, AI SDK UI and eve formats
- Weighted results, seeded by the request
- Local server, inspector, and the `init`, `dev`, `test` and `route` commands
