import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";

import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";
import { Loading } from "../_components/load-state.tsx";
import { ApiKeys } from "./_components/api-keys.tsx";

export const metadata: Metadata = { title: "Settings" };

const PrefetchedSettings = async () => {
  await connection();
  prefetch(orpc.apiKey.list.queryOptions());

  return (
    <HydrateClient>
      <ApiKeys />
    </HydrateClient>
  );
};

const Page = () => (
  <div className="flex max-w-3xl flex-col gap-6">
    <h1 className="text-lg font-semibold">Settings</h1>
    <Suspense fallback={<Loading />}>
      <PrefetchedSettings />
    </Suspense>
  </div>
);

export default Page;
