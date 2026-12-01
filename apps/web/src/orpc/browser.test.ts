import assert from "node:assert/strict";
import { test } from "node:test";

import { orpc } from "./browser.ts";

test("the browser link refuses to run on the server instead of fetching the app over HTTP", async () => {
  await assert.rejects(orpc.collection.list.call(), /prefetch this query in the page/u);
});
