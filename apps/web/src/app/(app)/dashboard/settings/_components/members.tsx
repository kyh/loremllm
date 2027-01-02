"use client";

import type { SubmitEvent } from "react";
import { useState } from "react";
import type { ProjectRole } from "@repo/contract/organization/organization-schema";
import { PROJECT_ROLES } from "@repo/contract/organization/organization-schema";
import { alertDialog } from "@repo/ui/lib/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";
import { orpc } from "#/orpc/browser.ts";
import { useCan } from "../../../_components/project.ts";
import { Choice } from "../../_components/choice.tsx";
import { LoadFailed, Loading } from "../../_components/load-state.tsx";

type Member = RouterOutputs["organization"]["members"]["members"][number];

type Invitation = RouterOutputs["organization"]["members"]["invitations"][number];

const ROLE_LABELS = {
  admin: "Admin",
  editor: "Editor",
  owner: "Owner",
  viewer: "Viewer",
} satisfies Record<ProjectRole, string>;

const ROLE_TEXT = {
  admin: "Manages mocks, keys and members",
  editor: "Creates and changes mocks",
  owner: "Everything, and can delete the project",
  viewer: "Reads mocks and requests",
} satisfies Record<ProjectRole, string>;

const rolesFor = (isOwner: boolean) =>
  PROJECT_ROLES.filter((role) => isOwner || role !== "owner").map((role) => ({
    label: ROLE_LABELS[role],
    value: role,
  }));

const roleOf = (stored: string) => PROJECT_ROLES.find((role) => role === stored) ?? "editor";

interface InviteFormProps {
  isOwner: boolean;
  organizationId: string;
  onSent: () => void;
}

const InviteForm = ({ isOwner, onSent, organizationId }: InviteFormProps) => {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ProjectRole>("editor");

  const invite = useMutation({
    mutationFn: async () =>
      await authClient.organization.inviteMember({ email, organizationId, role }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.organization.members.key() });
      toast.success(`Invited ${email}`);
      onSent();
    },
  });

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    invite.mutate();
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="invite-email">Email</Label>
        <Input
          id="invite-email"
          type="email"
          autoComplete="off"
          required
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="invite-role">Role</Label>
        <Choice id="invite-role" items={rolesFor(isOwner)} value={role} onChange={setRole} />
        <p className="text-muted-foreground text-xs">{ROLE_TEXT[role]}.</p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={invite.isPending}>
          Send invitation
        </Button>
      </div>
    </form>
  );
};

const InviteDialog = ({
  isOwner,
  organizationId,
}: Pick<InviteFormProps, "isOwner" | "organizationId">) => {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>Invite</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite someone</DialogTitle>
          <DialogDescription>
            They join when they next sign in with this email. It works for seven days.
          </DialogDescription>
        </DialogHeader>
        <InviteForm
          isOwner={isOwner}
          organizationId={organizationId}
          onSent={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
};

interface MemberRowProps {
  member: Member;
  organizationId: string;
  canManage: boolean;
  isOwner: boolean;
}

const MemberRow = ({ canManage, isOwner, member, organizationId }: MemberRowProps) => {
  const queryClient = useQueryClient();
  const role = roleOf(member.role);
  const isEditable = canManage && !member.isYou && (isOwner || role !== "owner");

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: orpc.organization.members.key() });
  };

  const setRole = useMutation({
    mutationFn: async (next: ProjectRole) =>
      await authClient.organization.updateMemberRole({
        memberId: member.id,
        organizationId,
        role: next,
      }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: () => {
      invalidate();
      toast.success("Role changed");
    },
  });

  const remove = useMutation({
    mutationFn: async () =>
      await authClient.organization.removeMember({
        memberIdOrEmail: member.id,
        organizationId,
      }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: () => {
      invalidate();
      toast.success(`Removed ${member.user.email}`);
    },
  });

  const confirmRemove = () => {
    alertDialog.open(`Remove ${member.user.email}?`, {
      action: {
        label: "Remove",
        onClick: async () => {
          await remove.mutateAsync();
        },
      },
      description:
        "They lose access at once. Keys they copied still work, so revoke any they shouldn't have.",
    });
  };

  return (
    <li className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2">
      <p className="min-w-0 truncate text-sm">
        {member.user.email}
        {member.isYou ? <span className="text-muted-foreground"> (you)</span> : null}
      </p>
      {isEditable ? (
        <div className="flex items-center gap-2">
          <Choice
            label={`Role of ${member.user.email}`}
            items={rolesFor(isOwner)}
            value={role}
            disabled={setRole.isPending}
            onChange={(next) => {
              setRole.mutate(next);
            }}
            className="w-28"
          />
          <Button
            variant="destructive-ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={confirmRemove}
          >
            Remove
          </Button>
        </div>
      ) : (
        <span className="text-muted-foreground text-sm">{ROLE_LABELS[role]}</span>
      )}
    </li>
  );
};

const InvitationRow = ({ invitation }: { invitation: Invitation }) => {
  const queryClient = useQueryClient();

  const cancel = useMutation({
    mutationFn: async () =>
      await authClient.organization.cancelInvitation({ invitationId: invitation.id }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.organization.members.key() });
      toast.success("Invitation canceled");
    },
  });

  return (
    <li className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2">
      <p className="flex min-w-0 items-center gap-2 text-sm">
        <span className="truncate">{invitation.email}</span>
        <Badge variant="outline">Invited</Badge>
      </p>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground text-sm">
          {ROLE_LABELS[roleOf(invitation.role ?? "")]}
        </span>
        <Button
          variant="ghost"
          size="sm"
          loading={cancel.isPending}
          onClick={() => {
            cancel.mutate();
          }}
        >
          Cancel
        </Button>
      </div>
    </li>
  );
};

export const Members = () => {
  const people = useQuery(orpc.organization.members.queryOptions());
  const project = useQuery(orpc.organization.current.queryOptions());
  const canManage = useCan("members:write");
  const isOwner = useCan("project:delete");

  if (people.isPending || project.isPending) {
    return <Loading />;
  }

  if (people.isError) {
    return (
      <LoadFailed
        title="Failed to load members"
        message={people.error.message}
        onRetry={() => {
          void people.refetch();
        }}
      />
    );
  }

  if (project.isError) {
    return (
      <LoadFailed
        title="Failed to load members"
        message={project.error.message}
        onRetry={() => {
          void project.refetch();
        }}
      />
    );
  }

  const organizationId = project.data.id;

  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-sm font-medium">Members</h2>
        {canManage ? <InviteDialog isOwner={isOwner} organizationId={organizationId} /> : null}
      </div>
      <ul className="border-border divide-border divide-y rounded-lg border">
        {people.data.members.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            organizationId={organizationId}
            canManage={canManage}
            isOwner={isOwner}
          />
        ))}
        {people.data.invitations.map((invitation) => (
          <InvitationRow key={invitation.id} invitation={invitation} />
        ))}
      </ul>
    </section>
  );
};
