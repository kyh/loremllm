import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  draftFromInteraction,
  editDialogReducer,
  parseInteractionDraft,
} from "./interaction-draft.ts";

const filled = { description: "  d ", input: " in ", output: " out ", title: " t " };

describe("parseInteractionDraft", () => {
  test("trims every field", () => {
    assert.deepEqual(parseInteractionDraft(filled), {
      ok: true,
      value: { description: "d", input: "in", output: "out", title: "t" },
    });
  });

  test("refuses a draft missing its title, input or output", () => {
    for (const field of ["title", "input", "output"] as const) {
      assert.deepEqual(parseInteractionDraft({ ...filled, [field]: "   " }), {
        error: "Title, input, and output are required",
        ok: false,
      });
    }
  });

  test("allows an empty description", () => {
    assert.equal(parseInteractionDraft({ ...filled, description: "" }).ok, true);
  });
});

describe("editDialogReducer", () => {
  const interaction = { description: null, input: "q", output: "a", title: "T" };
  const closed = { draft: draftFromInteraction(interaction), open: false };

  test("opens on a fresh draft of the interaction and keeps edits", () => {
    const stale = { ...closed, draft: { ...closed.draft, title: "old" } };

    const opened = editDialogReducer(stale, {
      draft: draftFromInteraction(interaction),
      type: "open",
    });

    const edited = editDialogReducer(opened, { field: "output", type: "edit", value: "b" });

    assert.deepEqual(edited, {
      draft: { description: "", input: "q", output: "b", title: "T" },
      open: true,
    });
  });

  test("closing keeps the draft for the closing animation", () => {
    const open = { ...closed, open: true };

    assert.deepEqual(editDialogReducer(open, { type: "close" }), closed);
  });

  test("ignores an edit while closed", () => {
    assert.equal(editDialogReducer(closed, { field: "title", type: "edit", value: "x" }), closed);
  });
});
