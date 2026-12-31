"use client";

import { alertDialog } from "@repo/ui/lib/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";
import { orpc } from "#/orpc/browser.ts";
import { openProject } from "../../../_components/project.ts";

type Project = RouterOutputs["organization"]["current"];

const LeaveProjectCard = ({ project }: { project: Project }) => {
  const isOwner = project.permissions.includes("project:delete");

  const leave = useMutation({
    mutationFn: async () =>
      isOwner
        ? await authClient.organization.delete({ organizationId: project.id })
        : await authClient.organization.leave({ organizationId: project.id }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: openProject,
  });

  const verb = isOwner ? "Delete" : "Leave";

  const text = isOwner
    ? "Its mocks, collections and keys go with it. Remove the other members first."
    : "You lose access to its mocks until someone invites you again.";

  const confirm = () => {
    alertDialog.open(`${verb} ${project.slug}?`, {
      action: {
        label: verb,
        onClick: async () => {
          await leave.mutateAsync();
        },
      },
      description: isOwner
        ? "Every mock's address stops answering at once. This can't be undone."
        : text,
    });
  };

  return (
    <section className="border-border flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-0.5">
        <h2 className="text-sm font-medium">{verb} project</h2>
        <p className="text-muted-foreground text-sm">{text}</p>
      </div>
      <Button
        variant="destructive"
        size="sm"
        disabled={leave.isPending || leave.isSuccess}
        onClick={confirm}
      >
        {verb} {project.slug}
      </Button>
    </section>
  );
};

export const LeaveProject = () => {
  const project = useQuery(orpc.organization.current.queryOptions());

  return project.data ? <LeaveProjectCard project={project.data} /> : null;
};
