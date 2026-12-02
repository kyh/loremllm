import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { orpc } from "#/orpc/browser.ts";
import { forgetDeletedCollection } from "./collection-cache.ts";

const collection = (id: string) => ({
  createdAt: new Date(0),
  description: null,
  id,
  interactionCount: 0,
  isPublic: false,
  metadata: null,
  minSimilarity: 0.8,
  name: id,
  publicId: id,
  updatedAt: new Date(0),
});

test("forgetting a deleted collection never refetches its byId", async () => {
  const queryClient = new QueryClient();
  const listKey = orpc.collection.list.queryKey();
  const deletedKey = orpc.collection.byId.queryKey({ input: { collectionId: "deleted" } });
  const fetchedKeys: string[] = [];

  queryClient.setQueryData(listKey, [collection("deleted"), collection("kept")]);
  queryClient.setQueryData(deletedKey, { ...collection("deleted"), interactions: [] });

  const listObserver = new QueryObserver(queryClient, {
    queryFn: () => {
      fetchedKeys.push("list");

      return [collection("kept")];
    },
    queryKey: listKey,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const byIdObserver = new QueryObserver(queryClient, {
    queryFn: () => {
      fetchedKeys.push("byId");

      return { ...collection("deleted"), interactions: [] };
    },
    queryKey: deletedKey,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const unsubscribe = [listObserver.subscribe(() => {}), byIdObserver.subscribe(() => {})];

  const refetched = forgetDeletedCollection(queryClient, "deleted");

  assert.deepStrictEqual(
    queryClient.getQueryData(listKey)?.map((item) => item.id),
    ["kept"],
  );
  assert.strictEqual(queryClient.getQueryCache().find({ queryKey: deletedKey }), undefined);

  await refetched;
  assert.deepStrictEqual(fetchedKeys, ["list"]);

  for (const stop of unsubscribe) {
    stop();
  }
});
