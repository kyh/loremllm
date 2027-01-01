import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@repo/ui/components/logo";
import { Spinner } from "@repo/ui/components/spinner";

import { getSession } from "#/lib/auth-server.ts";
import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";
import { DashboardNav } from "./_components/dashboard-nav.tsx";
import { Invitations } from "./_components/invitations.tsx";
import { ProjectSwitcher } from "./_components/project-switcher.tsx";
import { SignOutButton } from "./_components/sign-out-button.tsx";

/** Signed-in app surfaces: never indexed. */
export const metadata: Metadata = {
  robots: { follow: false, index: false },
  title: "Dashboard",
};

const MAIN_CLASS = "mx-auto w-full max-w-6xl flex-1 px-4 py-6";

const prefetchProject = () => {
  prefetch(orpc.organization.current.queryOptions());
  prefetch(orpc.organization.list.queryOptions());
};

const CurrentProject = async () => {
  const session = await getSession();

  if (!session) {
    return null;
  }

  prefetchProject();

  return (
    <HydrateClient>
      <ProjectSwitcher />
    </HydrateClient>
  );
};

const RequireSession = async (props: Pick<LayoutProps<"/">, "children">) => {
  const session = await getSession();

  if (!session) {
    redirect("/auth/login");
  }

  prefetchProject();

  return (
    <HydrateClient>
      <main className={MAIN_CLASS}>
        <Invitations />
        {props.children}
      </main>
    </HydrateClient>
  );
};

const Account = async () => {
  const session = await getSession();

  if (!session) {
    return null;
  }

  return (
    <>
      <span className="text-muted-foreground hidden text-xs sm:inline">{session.user.email}</span>
      <SignOutButton />
    </>
  );
};

const Layout = (props: LayoutProps<"/">) => (
  <div className="flex min-h-dvh flex-col">
    <header className="border-border/60 bg-background/80 sticky top-0 z-10 border-b backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-2 gap-y-2 sm:gap-x-6 px-4 py-3">
        <Link href="/" className="flex shrink-0 items-center">
          <Logo />
        </Link>
        <Suspense>
          <CurrentProject />
        </Suspense>
        <div className="order-last w-full sm:order-none sm:w-auto">
          <Suspense>
            <DashboardNav />
          </Suspense>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <Suspense>
            <Account />
          </Suspense>
        </div>
      </div>
    </header>
    <Suspense
      fallback={
        <main className={MAIN_CLASS}>
          <div className="flex justify-center py-12">
            <Spinner />
          </div>
        </main>
      }
    >
      <RequireSession>{props.children}</RequireSession>
    </Suspense>
  </div>
);

export default Layout;
