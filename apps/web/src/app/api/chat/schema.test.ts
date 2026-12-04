import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseRequestPayload, PayloadError } from "./schema.ts";

describe("parseRequestPayload", () => {
  test("reads a chat body down to its collection and the last user message's text", () => {
    assert.deepEqual(
      parseRequestPayload({
        collectionId: "demo",
        messages: [
          { parts: [{ text: "first", type: "text" }], role: "user" },
          { parts: [{ text: "reply", type: "text" }], role: "assistant" },
          {
            parts: [
              { text: "What is ", type: "text" },
              { type: "file" },
              { text: "LoremLLM? ", type: "text" },
            ],
            role: "user",
          },
        ],
        type: "chat",
      }),
      { collectionId: "demo", query: "What is LoremLLM?", type: "chat" },
    );
  });

  test("infers the type from the body when none is given", () => {
    assert.deepEqual(parseRequestPayload({ markdown: " # Hi " }), {
      markdown: "# Hi",
      type: "markdown",
    });
    assert.equal(parseRequestPayload({ collectionId: "demo" }).type, "chat");
    assert.equal(parseRequestPayload({}).type, "lorem");
  });

  test("fills lorem defaults and drops the messages", () => {
    assert.deepEqual(parseRequestPayload({ messages: [], type: "lorem", units: "words" }), {
      params: {
        count: 1,
        paragraphLowerBound: 3,
        paragraphUpperBound: 7,
        sentenceLowerBound: 5,
        sentenceUpperBound: 15,
        suffix: "\n",
        units: "words",
      },
      type: "lorem",
    });
  });

  test("refuses blank markdown and unknown types as payload errors", () => {
    assert.throws(() => parseRequestPayload({ markdown: "   ", type: "markdown" }), PayloadError);
    assert.throws(() => parseRequestPayload({ type: "image" }), /Unknown request type "image"/u);
  });
});
