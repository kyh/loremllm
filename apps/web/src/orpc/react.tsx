"use client";

import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";

import type { ContractClient } from "@repo/contract";
import { createQueryClient } from "./query-client";

let clientQueryClientSingleton: QueryClient | undefined;

const getQueryClient = () => {
  if (typeof window === "undefined") {
    return createQueryClient();
  }

  return (clientQueryClientSingleton ??= createQueryClient());
};

const getBrowserOrigin = () => {
  if (typeof window === "undefined") {
    throw new TypeError(
      "The browser RPC link does not run on the server: prefetch this query in the page (@/orpc/server).",
    );
  }

  return window.location.origin;
};

const link = new RPCLink({
  headers: () => ({ "x-orpc-source": "nextjs-react" }),
  interceptors: [
    async (options) => {
      try {
        return await options.next();
      } catch (error) {
        if (process.env.NODE_ENV === "development") {
          console.error(error);
        }

        throw error;
      }
    },
  ],
  origin: getBrowserOrigin,
  url: "/api/orpc",
});

const client: ContractClient = createORPCClient(link);

/**
 * Typesafe query/mutation option builders — use with TanStack Query hooks:
 * `useQuery(orpc.collection.list.queryOptions())`.
 *
 * A plain module export rather than a React context: oRPC's utils are built
 * from the client, and the browser only ever has one.
 */
export const orpc = createTanstackQueryUtils(client);

export const ORPCReactProvider = (props: { children: React.ReactNode }) => {
  const queryClient = getQueryClient();

  return <QueryClientProvider client={queryClient}>{props.children}</QueryClientProvider>;
};
