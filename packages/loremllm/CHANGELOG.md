# Changelog

## 0.2.0

- `login`, `push`, `pull`, `logs` and `keys create` work with mocks hosted on loremllm.com
- `record` runs a command and saves what its model answers, `promote` turns recordings into a mock, and `dev` serves them, MCP servers included
- `mockFromFiles` in `loremllm/recordings` turns recording files into a mock, in a browser too
- `loremllm eval` runs evals and prints pass rates by scorer and by weighted result
- `loadMock` in `loremllm/node` reads one mock from the project, or the hosted one when `LOREMLLM_KEY` is set
- `mockModel` and `mockTransport` in `loremllm/ai-sdk`: a mock as an AI SDK model or a `useChat` transport
- `mockEveHandler` in `loremllm/eve`: a mock as a request handler for eve clients
- Chunks sent before an `abort` fault now reach the client, even with no latency
- `onMatch` engine option
- Mocks as MCP servers: an `mcp` block with tools, resources and prompts, served at `/mcp`
- `watchMcp`, an engine option that tells MCP clients when the mock's lists change
- `toolError`, `image` and `resourceLink`
- `scenarios` can be left out of a mock that is only an MCP server

## 0.1.0

- Mocks as scenarios, served in OpenAI, Anthropic, AI SDK UI and eve formats
- Weighted results, seeded by the request
- Local server, inspector, and the `init`, `dev`, `test` and `route` commands
