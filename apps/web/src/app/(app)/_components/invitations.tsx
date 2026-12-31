"use client";

import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";
import { orpc } from "#/orpc/browser.ts";
import { openProject } from "./project.ts";

type Invitation = RouterOutputs["organization"]["list"]["invitations"][number];

const InvitationRow = ({ invitation }: { invitation: Invitation }) => {
  const queryClient = useQueryClient();

  const accept = useMutation({
    mutationFn: async () =>
      await authClient.organization.acceptInvitation({ invitationId: invitation.id }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: openProject,
  });

  const decline = useMutation({
    mutationFn: async () =>
      await authClient.organization.rejectInvitation({ invitationId: invitation.id }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.organization.list.key() });
    },
  });

  return (
    <li className="border-border bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
      <p className="min-w-0 text-sm break-words">
        {invitation.invitedBy} invited you to <strong>{invitation.project}</strong> as{" "}
        {invitation.role}.
      </p>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          size="sm"
          loading={decline.isPending}
          onClick={() => {
            decline.mutate();
          }}
        >
          Decline
        </Button>
        <Button
          size="sm"
          loading={accept.isPending || accept.isSuccess}
          onClick={() => {
            accept.mutate();
          }}
        >
          Join
        </Button>
      </div>
    </li>
  );
};

export const Invitations = () => {
  const list = useQuery(orpc.organization.list.queryOptions());
  const invitations = list.data?.invitations ?? [];

  if (invitations.length === 0) {
    return null;
  }

  return (
    <ul aria-label="Invitations" className="mb-6 grid gap-2">
      {invitations.map((invitation) => (
        <InvitationRow key={invitation.id} invitation={invitation} />
      ))}
    </ul>
  );
};
