import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";

import { AuthForm } from "#/app/(auth)/_components/auth-form.tsx";
import { safeNextPath } from "#/app/(auth)/_components/next-path.ts";

export const metadata: Metadata = {
  title: "Register",
};

const Form = async ({ searchParams }: Pick<PageProps<"/auth/register">, "searchParams">) => {
  const { next } = await searchParams;

  return <AuthForm nextPath={safeNextPath(next)} />;
};

const Page = ({ searchParams }: PageProps<"/auth/register">) => (
  <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-[350px]">
    <div className="flex flex-col text-center">
      <h1 className="text-lg font-light">Create an account</h1>
    </div>
    <Suspense>
      <Form searchParams={searchParams} />
    </Suspense>
    <p className="text-muted-foreground px-8 text-center text-sm">
      Already have an account?{" "}
      <Link href="/auth/login" className="underline">
        Login
      </Link>
    </p>
  </div>
);

export default Page;
