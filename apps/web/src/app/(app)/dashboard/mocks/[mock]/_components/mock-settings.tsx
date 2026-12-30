"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { alertDialog } from "@repo/ui/lib/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { orpc } from "#/orpc/browser.ts";

interface MockSettingsProps {
  mock: RouterOutputs["mock"]["byId"];
  canEdit: boolean;
  isManaged: boolean;
}

const Row = ({ children, text, title }: { children: ReactNode; text: string; title: string }) => (
  <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="space-y-0.5">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-muted-foreground text-sm">{text}</p>
    </div>
    {children}
  </div>
);

export const MockSettings = ({ canEdit, isManaged, mock }: MockSettingsProps) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isPublic = mock.visibility === "public";

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: orpc.mock.key() });
  };

  const setVisibility = useMutation({
    ...orpc.mock.update.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to change who can call it");
    },
    onSuccess: ({ visibility }) => {
      invalidate();
      toast.success(`The mock is now ${visibility}`);
    },
  });

  const forgetConversations = useMutation({
    ...orpc.mock.resetConversations.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to reset conversations");
    },
    onSuccess: () => {
      invalidate();
      toast.success("Every conversation starts over");
    },
  });

  const deleteMock = useMutation({
    ...orpc.mock.delete.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to delete the mock");
    },
    onSuccess: () => {
      router.push("/dashboard/mocks");
      queryClient.removeQueries({ queryKey: orpc.mock.byId.key({ input: { mock: mock.slug } }) });
      void queryClient.invalidateQueries({ queryKey: orpc.mock.list.key() });
      toast.success("Mock deleted");
    },
  });

  const confirmDelete = () => {
    alertDialog.open(`Delete ${mock.slug}?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await deleteMock.mutateAsync({ mock: mock.slug });
        },
      },
      description:
        "Its address stops answering at once. Its versions and requests are deleted too, and can't be brought back.",
    });
  };

  return (
    <div className="border-border divide-border divide-y rounded-lg border">
      <Row
        title={isPublic ? "Public" : "Private"}
        text={
          isPublic
            ? "Anyone with the address can call it, with any key or none."
            : "Only requests with a key of this project can call it."
        }
      >
        <Button
          variant="outline"
          size="sm"
          disabled={isManaged || !canEdit}
          loading={setVisibility.isPending}
          onClick={() => {
            setVisibility.mutate({
              changes: { visibility: isPublic ? "private" : "public" },
              mock: mock.slug,
            });
          }}
        >
          {isPublic ? "Make private" : "Make public"}
        </Button>
      </Row>
      <Row
        title="Conversations"
        text="A scenario with several replies in turn remembers which one each conversation is at. This starts them all over."
      >
        <Button
          variant="outline"
          size="sm"
          disabled={!canEdit}
          loading={forgetConversations.isPending}
          onClick={() => {
            forgetConversations.mutate({ mock: mock.slug });
          }}
        >
          Reset conversations
        </Button>
      </Row>
      <Row title="Delete" text="Delete the mock, its versions and its requests.">
        <Button
          variant="destructive"
          size="sm"
          disabled={!canEdit || deleteMock.isPending}
          onClick={confirmDelete}
        >
          Delete mock
        </Button>
      </Row>
    </div>
  );
};
