import assert from "node:assert/strict";
import { it } from "node:test";

import "./mcp/server.ts";
import { defineMock, text } from "./builders.ts";
import { createMockEngine } from "./engine.ts";
import { mockEveHandler } from "./eve.ts";

it("answers eve requests under any path", async () => {
  const engine = createMockEngine(
    defineMock("support-bot", {
      scenarios: [
        { reply: text("Hello"), when: { turn: 1 } },
        { reply: text("Again"), when: { turn: 2 } },
      ],
    }),
    { latency: "none" },
  );

  const handler = mockEveHandler(engine);

  const send = async (route: string, message: string) => {
    const response = await handler(
      new Request(`https://app.test/api/mock/eve/v1/session${route}`, {
        body: JSON.stringify({ message }),
        method: "POST",
      }),
    );

    return response.headers.get("x-eve-session-id");
  };

  const session = await send("", "Hi");
  await send(`/${session}`, "Hi");

  const events = await handler(
    new Request(`https://app.test/api/mock/eve/v1/session/${session}/stream`),
  );

  const written = await events.text();
  assert.match(written, /Hello[\s\S]+Again/u);
  assert.deepEqual(
    engine.requests.map((log) => log.request.endpoint),
    ["eve", "eve"],
  );
});
