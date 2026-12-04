import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { streamMarkdownResponse } from "./markdown-stream.ts";

const uiChunk = z.looseObject({ type: z.string() });

const readChunks = async (response: Response) => {
  const text = await response.text();

  return text
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => uiChunk.parse(JSON.parse(line.slice("data: ".length))));
};

describe("streamMarkdownResponse", () => {
  test("streams text word by word and a tool fence as a call and its result", async () => {
    const chunks = await readChunks(
      streamMarkdownResponse(
        "Checking now.\n```tool weather id=call-1\ninput:\n  city: SF\noutput:\n  temp: 72\n```\nDone.",
        { messageMetadata: { interactionId: "i-1" }, prompt: "weather?" },
      ),
    );

    const text = chunks
      .filter((chunk) => chunk.type === "text-delta")
      .map((chunk) => chunk.delta)
      .join("");

    assert.equal(text, "Checking now.\n\nDone.");
    assert.deepEqual(
      chunks.find((chunk) => chunk.type === "tool-input-available"),
      {
        dynamic: true,
        input: { city: "SF" },
        providerExecuted: true,
        toolCallId: "call-1",
        toolName: "weather",
        type: "tool-input-available",
      },
    );
    assert.deepEqual(
      chunks.find((chunk) => chunk.type === "tool-output-available"),
      {
        output: { temp: 72 },
        providerExecuted: true,
        toolCallId: "call-1",
        type: "tool-output-available",
      },
    );
    assert.deepEqual(chunks.at(-1), {
      finishReason: "stop",
      messageMetadata: { interactionId: "i-1" },
      type: "finish",
    });
  });

  test("streams a failed tool fence as an error result", async () => {
    const chunks = await readChunks(
      streamMarkdownResponse("```tool lookup\nstate: output-error\nerrorText: Timed out\n```"),
    );

    assert.deepEqual(
      chunks.find((chunk) => chunk.type === "tool-output-error"),
      {
        errorText: "Timed out",
        providerExecuted: true,
        toolCallId: "tool-call-1",
        type: "tool-output-error",
      },
    );
  });

  test("keeps a fence whose YAML doesn't parse as plain text", async () => {
    const chunks = await readChunks(streamMarkdownResponse("```tool x\n: [\n```"));

    assert.equal(
      chunks.some((chunk) => chunk.type.startsWith("tool-")),
      false,
    );
    assert.equal(
      chunks
        .filter((chunk) => chunk.type === "text-delta")
        .map((chunk) => chunk.delta)
        .join(""),
      "```tool x\n: [\n```",
    );
  });
});
