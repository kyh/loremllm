import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  parseCollectionSettings,
  parseNewCollection,
  settingsDraftFromCollection,
} from "./collection-draft.ts";

describe("parseNewCollection", () => {
  test("trims the name and drops an empty description", () => {
    assert.deepEqual(parseNewCollection({ description: "  ", name: " Demo " }), {
      ok: true,
      value: { description: undefined, name: "Demo" },
    });
  });

  test("refuses a blank name", () => {
    assert.deepEqual(parseNewCollection({ description: "x", name: "   " }), {
      error: "Collection name is required",
      ok: false,
    });
  });
});

describe("parseCollectionSettings", () => {
  const draft = settingsDraftFromCollection({
    description: null,
    minSimilarity: 0.456,
    name: "Demo",
  });

  test("seeds the threshold as a whole percent", () => {
    assert.deepEqual(draft, { description: "", minSimilarityPercent: "46", name: "Demo" });
  });

  test("reads the threshold back as a fraction and keeps an empty description", () => {
    assert.deepEqual(parseCollectionSettings(draft), {
      ok: true,
      value: { description: "", minSimilarity: 0.46, name: "Demo" },
    });
  });

  test("refuses a threshold outside 0 to 100", () => {
    for (const minSimilarityPercent of ["-1", "101", "abc"]) {
      assert.deepEqual(parseCollectionSettings({ ...draft, minSimilarityPercent }), {
        error: "Match threshold must be between 0 and 100",
        ok: false,
      });
    }
  });

  test("refuses a blank name", () => {
    assert.equal(parseCollectionSettings({ ...draft, name: " " }).ok, false);
  });
});
