# @loremllm/anthropic

Run a [LoremLLM mock](https://www.loremllm.com/docs/mocks) behind the Anthropic SDK, in your own process. No network, no key.

```bash
npm install -D @loremllm/anthropic loremllm
```

```ts
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropicMock } from "@loremllm/anthropic";
import { defineMock, text, toolCall } from "loremllm";

const mock = createAnthropicMock(
  defineMock("support-bot", {
    scenarios: [
      { when: { prompt: /refund/i }, reply: toolCall("lookupOrder", { id: "A-1042" }) },
      { when: { toolResult: "lookupOrder" }, reply: text("Done.") },
    ],
  }),
  { latency: "none" },
);

const anthropic = new Anthropic({ apiKey: "not-checked", fetch: mock.fetch });
```

`mock.requests` lists every request with the scenario that answered it, and `mock.reset()` forgets them.

Docs: [loremllm.com/docs/packages/anthropic](https://www.loremllm.com/docs/packages/anthropic)

## License

MIT
