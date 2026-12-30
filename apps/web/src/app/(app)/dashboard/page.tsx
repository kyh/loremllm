import { Suspense } from "react";
import { connection } from "next/server";

import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";
import { Loading } from "./_components/load-state.tsx";
import { MockList } from "./mocks/_components/mock-list.tsx";

export const metadata = { title: "Mocks" };

const PrefetchedMocks = async () => {
  await connection();
  prefetch(orpc.mock.list.queryOptions());

  return (
    <HydrateClient>
      <MockList />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense fallback={<Loading />}>
    <PrefetchedMocks />
  </Suspense>
);

export default Page;
