"use client";

import Link from "next/link";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog";
import { useQuery } from "@tanstack/react-query";

import { orpc } from "#/orpc/browser.ts";
import { useCan } from "../../../_components/project.ts";
import { LoadFailed, Loading, NothingYet } from "../../_components/load-state.tsx";
import { NewMockForm } from "./new-mock-form.tsx";

const WHAT_IT_IS = "A mock answers in place of a model, with the replies you give it.";

export const MockList = () => {
  const mocks = useQuery(orpc.mock.list.queryOptions());
  const canEdit = useCan("mocks:write");

  if (mocks.isPending) {
    return <Loading />;
  }

  if (mocks.isError) {
    return (
      <LoadFailed
        title="Failed to load mocks"
        message={mocks.error.message}
        onRetry={() => {
          void mocks.refetch();
        }}
      />
    );
  }

  if (mocks.data.length === 0 && !canEdit) {
    return <NothingYet>No mocks yet. An editor of this project can add one.</NothingYet>;
  }

  if (mocks.data.length === 0) {
    return (
      <Card className="mx-auto max-w-2xl">
        <CardHeader>
          <CardTitle>Create your first mock</CardTitle>
          <CardDescription>{WHAT_IT_IS}</CardDescription>
        </CardHeader>
        <CardContent>
          <NewMockForm />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-lg font-semibold">Mocks</h1>
        {canEdit ? (
          <Dialog>
            <DialogTrigger render={<Button size="sm" />}>New mock</DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>New mock</DialogTitle>
                <DialogDescription>{WHAT_IT_IS}</DialogDescription>
              </DialogHeader>
              <NewMockForm />
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
      <ul className="border-border divide-border divide-y rounded-lg border">
        {mocks.data.map((mock) => (
          <li key={mock.slug}>
            <Link
              href={`/dashboard/mocks/${mock.slug}`}
              className="hover:bg-muted/50 focus-visible:ring-ring/50 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 outline-none focus-visible:ring-3"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{mock.slug}</span>
                <span className="text-muted-foreground truncate font-mono text-xs">
                  {mock.path}
                </span>
              </span>
              <span className="text-muted-foreground flex items-center gap-2 text-xs">
                {mock.managedBy === "config" ? <Badge variant="outline">Config</Badge> : null}
                <Badge variant="outline">
                  {mock.visibility === "public" ? "Public" : "Private"}
                </Badge>
                <span className="tabular-nums">v{mock.version}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
};
