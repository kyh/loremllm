"use client";

import type { RouterInputs } from "@repo/contract";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQuery } from "@tanstack/react-query";

import { orpc } from "#/orpc/browser.ts";
import { LoadFailed, Loading } from "../../_components/load-state.tsx";
import { matchingCode } from "./matching-code.ts";

type Login = RouterInputs["apiKey"]["approveLogin"];

export const ApproveLogin = ({ login }: { login: Login }) => {
  const project = useQuery(orpc.organization.current.queryOptions());

  const approve = useMutation({
    ...orpc.apiKey.approveLogin.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to approve the login");
    },
  });

  if (project.isPending) {
    return <Loading />;
  }

  if (project.isError) {
    return (
      <LoadFailed
        title="Failed to load the project"
        message={project.error.message}
        onRetry={() => {
          void project.refetch();
        }}
      />
    );
  }

  if (approve.isSuccess) {
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>You’re logged in</CardTitle>
          <CardDescription>Go back to your terminal. You can close this page.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>Log in to {project.data.slug}?</CardTitle>
        <CardDescription>
          The command line on {login.name} gets a key to this project that does what your role
          allows. Pick another project in the menu at the top.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="bg-muted rounded-md py-4 text-center font-mono text-2xl tracking-widest">
          {matchingCode(login.request)}
        </p>
        <p className="text-muted-foreground text-sm">
          Approve only if you ran <code>loremllm login</code> and your terminal shows this code. If
          someone sent you this link, close the page.
        </p>
        <Button
          loading={approve.isPending}
          onClick={() => {
            approve.mutate(login);
          }}
        >
          Approve
        </Button>
      </CardContent>
    </Card>
  );
};
