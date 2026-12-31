import { Suspense } from "react";
import type { Metadata } from "next";
import { approveLoginInput } from "@repo/contract/api-key/api-key-schema";

import { Loading, NothingYet } from "../_components/load-state.tsx";
import { ApproveLogin } from "./_components/approve-login.tsx";

export const metadata: Metadata = { title: "Log in to the command line" };

const Request = async ({ searchParams }: Pick<PageProps<"/dashboard/cli">, "searchParams">) => {
  const login = approveLoginInput.safeParse(await searchParams);

  return login.success ? (
    <ApproveLogin login={login.data} />
  ) : (
    <NothingYet>This link isn’t complete. Run “loremllm login” again.</NothingYet>
  );
};

const Page = ({ searchParams }: PageProps<"/dashboard/cli">) => (
  <Suspense fallback={<Loading />}>
    <Request searchParams={searchParams} />
  </Suspense>
);

export default Page;
