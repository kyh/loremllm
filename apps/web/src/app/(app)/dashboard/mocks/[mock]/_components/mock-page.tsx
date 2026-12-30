"use client";

import { useReducer, useState } from "react";
import Link from "next/link";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { orpc } from "#/orpc/browser.ts";
import { useCan } from "../../../../_components/project.ts";
import { LoadFailed, Loading } from "../../../_components/load-state.tsx";
import { ConnectCard } from "./connect-card.tsx";
import { editorReducer, openEditor } from "./editor-state.ts";
import { MockSettings } from "./mock-settings.tsx";
import { RequestInspector } from "./request-inspector.tsx";
import { ScenarioEditor } from "./scenario-editor.tsx";
import { VersionList } from "./version-list.tsx";

type Mock = RouterOutputs["mock"]["byId"];

const TABS = ["scenarios", "requests", "versions", "settings"] as const;

type Tab = (typeof TABS)[number];

const TAB_LABELS = {
  requests: "Requests",
  scenarios: "Scenarios",
  settings: "Settings",
  versions: "Versions",
} satisfies Record<Tab, string>;

const ManagedByConfig = ({ mock }: { mock: Mock }) => {
  const queryClient = useQueryClient();

  const takeOver = useMutation({
    ...orpc.mock.update.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to take over the mock");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.mock.key() });
      toast.success("You can edit it here now");
    },
  });

  return (
    <div className="border-border bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
      <p className="text-sm">
        A config file manages this mock, so it&apos;s read-only here.{" "}
        <span className="text-muted-foreground">
          If you take it over, a push from code stops until it’s forced.
        </span>
      </p>
      <Button
        variant="outline"
        size="sm"
        loading={takeOver.isPending}
        onClick={() => {
          takeOver.mutate({ changes: {}, managedBy: "dashboard", mock: mock.slug });
        }}
      >
        Take over
      </Button>
    </div>
  );
};

const MockWorkspace = ({ mock }: { mock: Mock }) => {
  const [tab, setTab] = useState<Tab>("scenarios");

  const [editor, dispatch] = useReducer(editorReducer, mock, (initial) =>
    openEditor(initial.definition, initial.version),
  );

  const canEdit = useCan("mocks:write");
  const isManaged = mock.managedBy === "config";
  const isReadOnly = isManaged || !canEdit;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/dashboard/mocks"
          className="text-muted-foreground hover:text-foreground text-sm"
        >
          Mocks
        </Link>
        <span aria-hidden className="text-muted-foreground text-sm">
          /
        </span>
        <h1 className="text-lg font-semibold">{mock.slug}</h1>
        <Badge variant="outline">{mock.visibility === "public" ? "Public" : "Private"}</Badge>
        <span className="text-muted-foreground text-xs tabular-nums">v{mock.version}</span>
      </div>
      <ConnectCard path={mock.path} isPublic={mock.visibility === "public"} />
      {isManaged && canEdit ? <ManagedByConfig mock={mock} /> : null}
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(TABS.find((name) => name === value) ?? "scenarios");
        }}
        className="gap-4"
      >
        <TabsList className="w-full sm:w-fit">
          {TABS.map((name) => (
            <TabsTrigger key={name} value={name}>
              {TAB_LABELS[name]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="scenarios">
          <ScenarioEditor mock={mock} editor={editor} dispatch={dispatch} isReadOnly={isReadOnly} />
        </TabsContent>
        <TabsContent value="requests">
          <RequestInspector
            slug={mock.slug}
            onCreateScenario={
              isReadOnly
                ? undefined
                : (scenario) => {
                    dispatch({ first: true, scenario, type: "add" });
                    setTab("scenarios");
                  }
            }
          />
        </TabsContent>
        <TabsContent value="versions">
          <VersionList
            mock={mock}
            isReadOnly={isReadOnly}
            onRestored={(restored) => {
              dispatch({
                definition: restored.definition,
                type: "load",
                version: restored.version,
              });
            }}
          />
        </TabsContent>
        <TabsContent value="settings">
          <MockSettings mock={mock} canEdit={canEdit} isManaged={isManaged} />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export const MockPage = ({ slug }: { slug: string }) => {
  const mock = useQuery(orpc.mock.byId.queryOptions({ input: { mock: slug } }));

  if (mock.isPending) {
    return <Loading />;
  }

  if (mock.isError) {
    return (
      <LoadFailed
        title={`Failed to load ${slug}`}
        message={mock.error.message}
        onRetry={() => {
          void mock.refetch();
        }}
      />
    );
  }

  return <MockWorkspace key={slug} mock={mock.data} />;
};
