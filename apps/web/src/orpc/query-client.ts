import { RPCSerializer } from "@orpc/client";
import { shouldRetryQuery } from "@repo/contract/client/query-retry";
import {
  defaultShouldDehydrateQuery,
  environmentManager,
  QueryClient,
} from "@tanstack/react-query";

const serializer = new RPCSerializer();

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      dehydrate: {
        serializeData: (data) => serializer.serialize(data, { useFormDataForBlobFields: false }),
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === "pending",
        shouldRedactErrors: () => false,
      },
      hydrate: {
        deserializeData: (data) => serializer.deserialize(data),
      },
      mutations: {
        networkMode: "always",
      },
      queries: {
        retry: (failureCount, error) =>
          !environmentManager.isServer() && shouldRetryQuery(failureCount, error),
        staleTime: 30 * 1000,
      },
    },
  });
