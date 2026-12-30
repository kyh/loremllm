# loremllm

A fake model you define in code. Point the OpenAI, Anthropic, Vercel AI SDK, eve or MCP client at it, and your own agent, tools and UI run for real.

```bash
npm install -D loremllm
npx loremllm init
npx loremllm dev
```

```ts
import { defineConfig, defineMock, error, oneOf, text, toolCall } from "loremllm";

export default defineConfig({
  mocks: [
    defineMock("support-bot", {
      scenarios: [
        { when: { prompt: /refund/i }, reply: toolCall("lookupOrder", { id: "A-1042" }) },
        {
          when: { toolResult: "lookupOrder" },
          reply: oneOf([
            { weight: 9, reply: text("Done. $48 is on its way back.") },
            { weight: 1, reply: error(503) },
          ]),
        },
      ],
    }),
  ],
});
```

```ts
import OpenAI from "openai";

const openai = new OpenAI({ apiKey: "x", baseURL: "http://localhost:4010/m/support-bot/v1" });
```

- **Scenarios** match on the prompt, its meaning, the turn, tool results, headers and more.
- **Weighted results** give one prompt several answers. The same request always draws the same one.
- **Tool loops** run your real tools. Only the model is fake.
- **Failures** on demand: rate limits, overloads, dropped streams, malformed chunks, timeouts.
- **MCP servers**: script tools, resources and prompts, and point any MCP client at them.
- **Record and replay.** `npx loremllm record --mock support-bot -- pnpm test` saves what a real model answers.
- **No network, no key.** Run it as a local server, or in process with `createMockEngine`.

`loremllm/ai-sdk` has `mockModel`, for `generateText` and `streamText`, and `mockTransport`, for `useChat`.

Docs: [loremllm.com/docs/mocks](https://www.loremllm.com/docs/mocks)

## License

MIT
