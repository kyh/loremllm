import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { describePart, readLog, scenarioFromRequest } from "./request-log.ts";
import { writeScenario } from "./scenario-draft.ts";

describe("a request in the inspector", () => {
  test("becomes a scenario that matches its prompt", () => {
    const log = readLog({ request: { lastUserMessage: "Refund me", messages: [] } });

    assert.deepEqual(writeScenario(scenarioFromRequest(log)), {
      reply: { text: "", type: "text" },
      when: { prompt: "Refund me" },
    });
  });

  test("becomes a scenario that matches the tool result it ends with", () => {
    const log = readLog({
      request: {
        lastUserMessage: "Refund me",
        toolResults: [{ output: { type: "json", value: 1 }, toolName: "lookup" }],
      },
    });

    assert.deepEqual(writeScenario(scenarioFromRequest(log)), {
      reply: { text: "", type: "text" },
      when: { toolResult: "lookup" },
    });
  });

  test("reads what is left of one that was trimmed", () => {
    const log = readLog({ parts: [], status: 200, trimmed: true });

    assert.equal(log.trimmed, true);
    assert.deepEqual(log.request.messages, []);
    assert.deepEqual(log.trace, []);
  });

  test("describes messages and parts", () => {
    assert.deepEqual(describePart({ text: "Hi", type: "text" }), { label: "", text: "Hi" });
    assert.deepEqual(
      describePart({ output: { type: "json", value: 3 }, toolName: "sum", type: "tool-result" }),
      { label: "tool-result sum", text: "3" },
    );
    assert.deepEqual(describePart({ ms: 5, type: "delay" }), { label: "delay", text: '{"ms":5}' });
  });
});
