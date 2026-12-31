import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";

import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";
import { Loading } from "../../_components/load-state.tsx";
import { MockPage } from "./_components/mock-page.tsx";

export const metadata: Metadata = { title: "Mock" };

const PrefetchedMock = async ({ params }: Pick<PageProps<"/dashboard/mocks/[mock]">, "params">) => {
  await connection();
  const { mock } = await params;
  prefetch(orpc.mock.byId.queryOptions({ input: { mock } }));

  return (
    <HydrateClient>
      <MockPage slug={mock} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/dashboard/mocks/[mock]">) => (
  <Suspense fallback={<Loading />}>
    <PrefetchedMock params={params} />
  </Suspense>
);

export default Page;
