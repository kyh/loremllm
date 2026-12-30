# @loremllm/openai

Run a [LoremLLM mock](https://www.loremllm.com/docs/mocks) behind the OpenAI SDK, in your own process. No network, no key.

```bash
npm install -D @loremllm/openai loremllm
```

```ts
import OpenAI from "openai";
import { createOpenAIMock } from "@loremllm/openai";
import { defineMock, text, toolCall } from "loremllm";

const mock = createOpenAIMock(
  defineMock("support-bot", {
    scenarios: [
      { when: { prompt: /refund/i }, reply: toolCall("lookupOrder", { id: "A-1042" }) },
      { when: { toolResult: "lookupOrder" }, reply: text("Done.") },
    ],
  }),
  { latency: "none" },
);

const openai = new OpenAI({ apiKey: "not-checked", fetch: mock.fetch });
```

`mock.requests` lists every request with the scenario that answered it, and `mock.reset()` forgets them.

Docs: [loremllm.com/docs/packages/openai](https://www.loremllm.com/docs/packages/openai)

## License

MIT
