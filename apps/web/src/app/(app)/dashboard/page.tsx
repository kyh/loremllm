import { connection } from "next/server";

import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";
import { MockDashboard } from "./_components/mock-dashboard.tsx";

const Page = async () => {
  await connection();
  prefetch(orpc.collection.list.queryOptions());

  return (
    <HydrateClient>
      <MockDashboard />
    </HydrateClient>
  );
};

export default Page;
