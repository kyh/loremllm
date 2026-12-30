# @loremllm/test

Test code that calls a model, without the model. Script its replies inside the test, let your own agent and tools run, and assert on what they did.

```bash
npm install -D @loremllm/test
```

```ts
import { mockLLM, text, toolCall } from "@loremllm/test";

test("refunds a delivered order", async () => {
  await using llm = await mockLLM();

  llm.on(/refund/i).replyOnce(toolCall("refund", { id: "A-1042", amount: 48 }));
  llm.on({ toolResult: "refund" }).reply(text("Done. $48 is on its way back."));

  await agent.run("Refund order A-1042", { baseURL: `${llm.url}/v1` });

  expect(llm).toHaveRequestedTool("refund", { amount: 48 });
});
```

- **Any client**: `llm.url` speaks the OpenAI, Anthropic, AI SDK UI and eve formats. `llm.model` is an AI SDK model.
- **Matchers** for Vitest (`@loremllm/test/vitest`) and Jest (`@loremllm/test/jest`). In other runners, use `llm.requested()`, `llm.received()` and `llm.prompted()`.
- **Evals**: `defineEval` runs your agent against weighted replies hundreds of times and reports pass rates, with no model spend. Run them with `npx loremllm eval`.

Docs: [loremllm.com/docs/packages/test](https://www.loremllm.com/docs/packages/test)

## License

MIT
