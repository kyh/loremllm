import { expect, test } from "vitest";

import { mockLLM, text, toolCall } from "../index.ts";
import { createAgent } from "./agent.test-utils.ts";

test("asserts on what the agent did", async () => {
  const llm = await mockLLM();
  llm.on("refund").reply(toolCall("refund", { amount: 48, id: "A-1042" }));
  llm.on({ toolResult: "refund" }).reply(text("Done."));
  await createAgent(`${llm.url}/v1`).run("Refund it");

  expect(llm).toHaveBeenPrompted(/^refund/iu);
  expect(llm).toHaveBeenRequestedTimes(2);
  expect(llm).toHaveMatchedScenario('on("refund")');
  expect(llm).toHaveReceivedToolResult("refund", { ok: true });
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- Vitest types `expect.any` as any
  expect(llm).toHaveRequestedTool("refund", { amount: expect.any(Number) });
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- Vitest types `expect.any` as any
  expect(llm).not.toHaveRequestedTool("refund", { amount: expect.any(String) });
  expect(llm).not.toHaveRequestedTool("lookupOrder");

  expect(() => {
    expect(llm).toHaveRequestedTool("refund", { amount: 1 });
  }).toThrow(/with \{"amount":1\}[\s\S]+got 2 requests[\s\S]+refund\(\{"amount":48/u);
  expect(() => {
    expect({}).toHaveBeenRequestedTimes(0);
  }).toThrow(/forget to await/u);
});
