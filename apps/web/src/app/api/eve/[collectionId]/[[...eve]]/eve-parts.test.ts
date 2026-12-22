import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStaticEveHandler } from "@loremllm/eve";
import { z } from "zod";

import { markdownToEveParts } from "./eve-parts.ts";

const created = z.object({ sessionId: z.string() });

const eveEvent = z.object({ data: z.looseObject({}), type: z.string() });

const requested = z.object({
  actions: z.array(z.object({ callId: z.string(), input: z.unknown(), toolName: z.string() })),
});

const post = (path: string) =>
  new Request(`http://localhost/eve/v1/session${path}`, {
    body: JSON.stringify({ message: "hi" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

const startSession = async (markdown: string) => {
  const handler = createStaticEveHandler({
    async *mockResponse({ messages }) {
      yield* await Promise.resolve(markdownToEveParts(markdown, messages));
    },
  });

  const response = await handler(post(""));
  const { sessionId } = created.parse(await response.json());

  return {
    readEvents: async () => {
      const stream = await handler(
        new Request(`http://localhost/eve/v1/session/${sessionId}/stream`),
      );

      const text = await stream.text();

      return text
        .trim()
        .split("\n")
        .map((line) => eveEvent.parse(JSON.parse(line)));
    },
    sendTurn: async () => await handler(post(`/${sessionId}`)),
  };
};

type Session = Awaited<ReturnType<typeof startSession>>;

const messagesOf = (events: Awaited<ReturnType<Session["readEvents"]>>) =>
  events.filter((event) => event.type === "message.completed").map((event) => event.data.message);

const callsOf = (events: Awaited<ReturnType<Session["readEvents"]>>) =>
  events
    .filter((event) => event.type === "actions.requested")
    .flatMap((event) => requested.parse(event.data).actions);

describe("markdownToEveParts", () => {
  test("streams a tool fence as a call and its result, between the text around it", async () => {
    const session = await startSession(
      "Checking now.\n```tool weather id=call-1\ninput:\n  city: SF\noutput:\n  temp: 72\n```\nDone.",
    );

    const events = await session.readEvents();

    assert.deepEqual(messagesOf(events), ["Checking now.\n", "\nDone."]);
    assert.deepEqual(callsOf(events), [
      { callId: "call-1", input: { city: "SF" }, toolName: "weather" },
    ]);
    assert.deepEqual(events.find((event) => event.type === "action.result")?.data.result, {
      callId: "call-1",
      kind: "tool-result",
      output: { temp: 72 },
      toolName: "weather",
    });
  });

  test("streams a failed tool fence as a failed result", async () => {
    const session = await startSession(
      "```tool lookup\nstate: output-error\nerrorText: Timed out\n```",
    );

    const events = await session.readEvents();
    const result = events.find((event) => event.type === "action.result");

    assert.equal(result?.data.status, "failed");
    assert.deepEqual(result?.data.error, { code: "TOOL_EXECUTION_FAILED", message: "Timed out" });
  });

  test("streams a call with no output as a call alone", async () => {
    const session = await startSession("```tool lookup\ninput:\n  id: 1\n```");
    const events = await session.readEvents();

    assert.equal(callsOf(events).length, 1);
    assert.equal(
      events.some((event) => event.type === "action.result"),
      false,
    );
  });

  test("never repeats a call id, within a reply or across a session's turns", async () => {
    const session = await startSession("```tool a id=x\n```\n```tool b id=x\n```\n```tool c\n```");
    await session.sendTurn();

    const ids = callsOf(await session.readEvents()).map((call) => call.callId);

    assert.deepEqual(ids, ["x", "x-2", "tool-call-3", "x-3", "x-4", "tool-call-3-2"]);
  });

  test("keeps a fence whose YAML doesn't parse as plain text", async (t) => {
    t.mock.method(console, "error", () => {});
    const session = await startSession("```tool x\n: [\n```");

    assert.deepEqual(messagesOf(await session.readEvents()), ["```tool x\n: [\n```"]);
  });
});
