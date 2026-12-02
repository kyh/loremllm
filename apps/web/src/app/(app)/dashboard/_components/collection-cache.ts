import type { QueryClient } from "@tanstack/react-query";

import { orpc } from "#/orpc/browser.ts";

/**
 * Drops a deleted collection from the cache before anything refetches it.
 * Invalidating every collection query would refetch the deleted `byId`
 * while the dashboard still observes it, and the server answers 404.
 */
export const forgetDeletedCollection = async (queryClient: QueryClient, collectionId: string) => {
  queryClient.setQueryData(orpc.collection.list.queryKey(), (collections) =>
    collections?.filter((item) => item.id !== collectionId),
  );
  queryClient.removeQueries({
    queryKey: orpc.collection.byId.queryKey({ input: { collectionId } }),
  });

  await queryClient.invalidateQueries({ queryKey: orpc.collection.list.key() });
};
