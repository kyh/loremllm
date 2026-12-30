import { defineEval, defineMock, oneOf, text, toolCall } from "../index.ts";
import { createAgent } from "./agent.test-utils.ts";

const mock = defineMock("support-bot", {
  scenarios: [
    {
      name: "refund",
      reply: oneOf([
        { name: "asks", reply: text("Are you sure?"), weight: 8 },
        { name: "acts", reply: toolCall("refund", { amount: 48, id: "A-1042" }), weight: 2 },
      ]),
      when: { prompt: /refund/iu },
    },
    { name: "refunded", reply: text("Done."), when: { toolResult: "refund" } },
  ],
});

export default defineEval({
  mock,
  name: "refund flow",
  samples: 200,
  task: async ({ llm }) => await createAgent(`${llm.url}/v1`).run("Refund order A-1042"),
  scorers: {
    "always answers": ({ output }) => output.length > 0,
    "asks first": ({ llm }) => !llm.requested("refund"),
    "half marks": ({ route }) => (route.result === "asks" ? 1 : 0.5),
  },
});
