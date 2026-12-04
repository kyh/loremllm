import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";

import { bindDraftField, draftReducer } from "./draft.ts";

const empty = { name: "", note: "" };

describe("draftReducer", () => {
  test("edits one field, leaving the rest", () => {
    assert.deepEqual(draftReducer(empty, { field: "name", type: "edit", value: "Ada" }), {
      name: "Ada",
      note: "",
    });
  });

  test("resets to the given draft", () => {
    const next = { name: "B", note: "c" };

    assert.equal(draftReducer(empty, { draft: next, type: "reset" }), next);
  });
});

describe("bindDraftField", () => {
  test("reads the field's value and dispatches its edits", () => {
    const dispatch = mock.fn();
    const field = bindDraftField({ name: "Ada", note: "" }, dispatch)("name");

    assert.equal(field.value, "Ada");

    field.onChange({ target: { value: "Grace" } });

    assert.deepEqual(dispatch.mock.calls[0]?.arguments, [
      { field: "name", type: "edit", value: "Grace" },
    ]);
  });
});
