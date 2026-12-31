import { Suspense } from "react";
import { connection } from "next/server";
import { Spinner } from "@repo/ui/components/spinner";

import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";
import { MockDashboard } from "../_components/mock-dashboard.tsx";

export const metadata = { title: "Collections" };

const PrefetchedDashboard = async () => {
  await connection();
  prefetch(orpc.collection.list.queryOptions());

  return (
    <HydrateClient>
      <MockDashboard />
    </HydrateClient>
  );
};

const Page = () => (
  <Suspense
    fallback={
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    }
  >
    <PrefetchedDashboard />
  </Suspense>
);

export default Page;
