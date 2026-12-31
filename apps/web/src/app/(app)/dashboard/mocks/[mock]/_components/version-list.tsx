"use client";

import { alertDialog } from "@repo/ui/lib/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { orpc } from "#/orpc/browser.ts";
import { LoadFailed, Loading } from "../../../_components/load-state.tsx";

type Mock = RouterOutputs["mock"]["byId"];

interface VersionListProps {
  mock: Mock;
  isReadOnly: boolean;
  onRestored: (mock: Mock) => void;
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export const VersionList = ({ isReadOnly, mock, onRestored }: VersionListProps) => {
  const queryClient = useQueryClient();
  const versions = useQuery(orpc.mock.versions.queryOptions({ input: { mock: mock.slug } }));

  const restore = useMutation({
    ...orpc.mock.restore.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to restore the version");
    },
    onSuccess: (restored) => {
      void queryClient.invalidateQueries({ queryKey: orpc.mock.key() });
      onRestored(restored);
      toast.success(`Published as version ${restored.version}`);
    },
  });

  const confirmRestore = (version: number) => {
    alertDialog.open(`Restore version ${version}?`, {
      action: {
        label: "Restore",
        onClick: async () => {
          await restore.mutateAsync({ mock: mock.slug, version });
        },
      },
      description:
        "It's published again as the newest version, and requests get it at once. Changes you haven't published are lost.",
    });
  };

  if (versions.isPending) {
    return <Loading />;
  }

  if (versions.isError) {
    return (
      <LoadFailed
        title="Failed to load versions"
        message={versions.error.message}
        onRetry={() => {
          void versions.refetch();
        }}
      />
    );
  }

  return (
    <ul className="border-border divide-border divide-y rounded-lg border">
      {versions.data.map(({ createdAt, version }) => (
        <li key={version} className="flex min-h-14 items-center justify-between gap-4 px-4 py-2">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm font-medium tabular-nums">Version {version}</span>
            <time dateTime={createdAt.toISOString()} className="text-muted-foreground text-xs">
              {when.format(createdAt)}
            </time>
          </span>
          {version === mock.version ? (
            <Badge variant="outline">Latest</Badge>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={isReadOnly || restore.isPending}
              onClick={() => {
                confirmRestore(version);
              }}
            >
              Restore
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
};
