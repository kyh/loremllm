import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { EditorState } from "./editor-state.ts";
import { editorReducer, openEditor, writeDefinition } from "./editor-state.ts";
import type { JsonObject } from "./fields.ts";
import { readMcpServer } from "./mcp-server.ts";
import { newScenario, readScenario } from "./scenario-draft.ts";

const scenarios: JsonObject[] = [
  {
    name: "refund",
    reply: { text: "Done", type: "text" },
    when: { prompt: { flags: "i", regex: "refund" }, turn: 2 },
  },
  {
    reply: {
      choices: [
        { name: "ok", reply: { sentences: [2, 4], type: "lorem" }, weight: 3 },
        {
          reply: [
            { ms: 10, type: "delay" },
            { status: 429, type: "error" },
          ],
        },
      ],
      type: "one-of",
    },
    stream: { pattern: "bursty" },
    when: {
      header: { "x-tenant": "a" },
      schema: true,
      semantic: { text: "money back", threshold: 0.4 },
      toolResult: "lookup",
      tools: ["lookup", "refund"],
    },
  },
  {
    reply: {
      loop: true,
      replies: [
        { input: { id: 1 }, toolName: "lookup", type: "tool-call" },
        { text: "Again", type: "text" },
      ],
      type: "sequence",
    },
  },
];

const definition: JsonObject = { model: "gpt-5", scenarios, slug: "support", visibility: "public" };

const names = (state: EditorState) => {
  const written = writeDefinition("support", state);
  assert.ok(written.ok);

  return openEditor(written.definition, 1).scenarios.map((scenario) =>
    scenario.view === "form" ? scenario.form.name : "json",
  );
};

describe("the scenario editor's draft", () => {
  test("writes back what it read, without the visibility the mock keeps elsewhere", () => {
    const state = openEditor(definition, 4);

    assert.deepEqual(
      state.scenarios.map(({ view }) => view),
      ["form", "form", "form"],
    );
    assert.equal(state.edited, false);
    assert.deepEqual(writeDefinition("support", state), {
      definition: { model: "gpt-5", scenarios, slug: "support" },
      ok: true,
    });
  });

  test("opens as JSON what the form would lose, and keeps it whole", () => {
    const exotic: JsonObject[] = [
      { reply: { text: "a", type: "text" }, when: { anyOf: [{ turn: 1 }, { turn: 3 }] } },
      { reply: { schema: true, type: "json" } },
      { reply: { text: "b", type: "text" }, when: { header: { a: "1", b: "2" } } },
      { reply: { replies: [{ choices: [], type: "one-of" }], type: "sequence" } },
    ];

    const state = openEditor({ scenarios: exotic, slug: "support" }, 1);

    assert.deepEqual(
      state.scenarios.map(({ view }) => view),
      ["json", "json", "json", "json"],
    );
    assert.deepEqual(writeDefinition("support", state), {
      definition: { scenarios: exotic, slug: "support" },
      ok: true,
    });
  });

  test("keeps the mcp block apart from the other options, until it's emptied", () => {
    const mcp = {
      tools: { act: { scenarios: [{ name: "ok", reply: { text: "a", type: "text" } }] } },
    };

    const state = openEditor({ mcp, model: "gpt-5", scenarios: [], slug: "support" }, 1);
    assert.equal(state.options, '{\n  "model": "gpt-5"\n}');

    assert.deepEqual(readMcpServer(state.mcp), {
      prompts: [],
      resources: [],
      tools: [{ description: undefined, name: "act", scenarios: ["ok"] }],
    });

    assert.deepEqual(writeDefinition("support", state), {
      definition: { mcp, model: "gpt-5", scenarios: [], slug: "support" },
      ok: true,
    });

    const emptied = editorReducer(state, { mcp: " ", type: "mcp" });

    assert.deepEqual(writeDefinition("support", emptied), {
      definition: { model: "gpt-5", scenarios: [], slug: "support" },
      ok: true,
    });

    assert.deepEqual(writeDefinition("support", { ...state, mcp: "{" }), {
      error: "The MCP server isn't valid JSON",
      ok: false,
    });

    assert.equal(readMcpServer("{"), null);
  });

  test("moves, adds and removes scenarios", () => {
    const opened = openEditor(
      { scenarios: ["a", "b", "c"].map((name) => ({ name, reply: { text: name, type: "text" } })) },
      1,
    );

    const [first] = opened.scenarios;
    assert.ok(first);

    const last = editorReducer(opened, { id: first.id, to: 2, type: "move" });
    assert.deepEqual(names(last), ["b", "c", "a"]);
    assert.equal(last.edited, true);

    const added = readScenario({ name: "new", reply: { text: "", type: "text" } });
    const grown = editorReducer(last, { first: true, scenario: added, type: "add" });
    assert.deepEqual(names(grown), ["new", "b", "c", "a"]);
    assert.equal(grown.openId, added.id);

    const shrunk = editorReducer(grown, { id: added.id, type: "remove" });
    assert.deepEqual(names(shrunk), ["b", "c", "a"]);
    assert.equal(shrunk.openId, null);
  });

  test("adds a scenario above the one that answers everything", () => {
    const reply = { text: "", type: "text" };
    const refund = { name: "refund", reply, when: { prompt: "refund" } };
    const added = newScenario("prompt", { text: "cancel" });
    const add = { scenario: added, type: "add" } as const;

    const caught = editorReducer(
      openEditor({ scenarios: [refund, { name: "fallback", reply }] }, 1),
      add,
    );

    assert.deepEqual(names(caught), ["refund", "", "fallback"]);
    assert.equal(caught.openId, added.id);

    const open = editorReducer(openEditor({ scenarios: [refund] }, 1), add);
    assert.deepEqual(names(open), ["refund", ""]);
  });

  test("says which scenario to fix, and how", () => {
    const state = openEditor(definition, 1);
    const [first, second] = state.scenarios;
    assert.ok(first?.view === "form" && second);

    const broken = editorReducer(state, {
      scenario: { id: second.id, json: "{", view: "json" },
      type: "change",
    });

    assert.deepEqual(writeDefinition("support", broken), {
      error: "Scenario 2: The scenario isn't valid JSON.",
      ok: false,
    });

    const wrongTurn = editorReducer(state, {
      scenario: {
        ...first,
        form: { ...first.form, conditions: [{ kind: "turn", values: { turn: "two" } }] },
      },
      type: "change",
    });

    assert.deepEqual(writeDefinition("support", wrongTurn), {
      error: "Scenario 1: Turn must be a number.",
      ok: false,
    });

    assert.deepEqual(
      writeDefinition("support", editorReducer(state, { options: "[]", type: "options" })),
      { error: "Mock options must be a JSON object", ok: false },
    );
  });
});
