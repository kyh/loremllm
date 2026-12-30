import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";

import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";
import { Loading } from "../_components/load-state.tsx";
import { ApiKeys } from "./_components/api-keys.tsx";
import { LeaveProject } from "./_components/leave-project.tsx";
import { Members } from "./_components/members.tsx";

export const metadata: Metadata = { title: "Settings" };

const PrefetchedSettings = async () => {
  await connection();
  prefetch(orpc.organization.current.queryOptions());
  prefetch(orpc.organization.members.queryOptions());

  return (
    <HydrateClient>
      <Members />
      <ApiKeys />
      <LeaveProject />
    </HydrateClient>
  );
};

const Page = () => (
  <div className="flex max-w-3xl flex-col gap-8">
    <h1 className="text-lg font-semibold">Settings</h1>
    <Suspense fallback={<Loading />}>
      <PrefetchedSettings />
    </Suspense>
  </div>
);

export default Page;
