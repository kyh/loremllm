"use client";

import type { SubmitEvent } from "react";
import { useReducer } from "react";
import { alertDialog } from "@repo/ui/lib/alert-dialog";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { MessageResponse } from "@repo/ui/components/ai-elements/message";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";
import { Textarea } from "@repo/ui/components/textarea";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { orpc } from "#/orpc/browser.ts";
import { bindDraftField } from "#/lib/draft.ts";
import {
  draftFromInteraction,
  editDialogReducer,
  parseInteractionDraft,
} from "./interaction-draft.ts";

type Interaction = RouterOutputs["collection"]["byId"]["interactions"][number];

interface InteractionsTableProps {
  canEdit: boolean;
  interactions: Interaction[];
}

const EditInteractionDialog = ({ interaction }: { interaction: Interaction }) => {
  const queryClient = useQueryClient();

  const [dialog, dispatch] = useReducer(editDialogReducer, interaction, (initial) => ({
    draft: draftFromInteraction(initial),
    open: false,
  }));

  const field = bindDraftField(dialog.draft, dispatch);

  const updateInteraction = useMutation({
    ...orpc.interaction.update.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to update interaction");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.collection.key() });
      toast.success("Mock interaction updated");
      dispatch({ type: "close" });
    },
  });

  const handleOpenChange = (nextOpen: boolean) => {
    dispatch(
      nextOpen ? { draft: draftFromInteraction(interaction), type: "open" } : { type: "close" },
    );
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const draft = parseInteractionDraft(dialog.draft);

    if (!draft.ok) {
      toast.error(draft.error);

      return;
    }

    updateInteraction.mutate({ ...draft.value, interactionId: interaction.id });
  };

  return (
    <Dialog open={dialog.open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>Edit</DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit mock response</DialogTitle>
          <DialogDescription>
            Changing the input re-generates the embedding used for matching.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor={`edit-title-${interaction.id}`}>Title</Label>
            <Input id={`edit-title-${interaction.id}`} {...field("title")} required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`edit-description-${interaction.id}`}>Description (optional)</Label>
            <Textarea
              id={`edit-description-${interaction.id}`}
              {...field("description")}
              rows={2}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`edit-input-${interaction.id}`}>Input (User Query)</Label>
            <Textarea id={`edit-input-${interaction.id}`} {...field("input")} rows={3} required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`edit-output-${interaction.id}`}>Output (Response)</Label>
            <Textarea id={`edit-output-${interaction.id}`} {...field("output")} rows={6} required />
          </div>
          <DialogFooter>
            <Button type="submit" loading={updateInteraction.isPending}>
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export const InteractionsTable = ({ canEdit, interactions }: InteractionsTableProps) => {
  const queryClient = useQueryClient();

  const deleteInteraction = useMutation({
    ...orpc.interaction.delete.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to delete interaction");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.collection.key() });
      toast.success("Mock interaction deleted");
    },
  });

  const confirmDelete = (interaction: Interaction) => {
    alertDialog.open(`Delete "${interaction.title}"?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await deleteInteraction.mutateAsync({ interactionId: interaction.id });
        },
      },
      description: "This mock response will stop matching queries immediately.",
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Mock responses</CardTitle>
        <CardDescription>
          Incoming queries are matched against these inputs via semantic search.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {interactions.length ? (
          <div className="-mx-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-56">Interaction</TableHead>
                  <TableHead className="min-w-64">Input</TableHead>
                  <TableHead className="min-w-88">Response</TableHead>
                  {canEdit ? (
                    <TableHead align="end" className="w-[1%]">
                      Actions
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {interactions.map((interaction) => (
                  <TableRow key={interaction.id}>
                    <TableCell verticalAlign="top" className="whitespace-normal">
                      <div className="leading-6 font-medium">{interaction.title}</div>
                      {interaction.description !== null && interaction.description !== "" ? (
                        <p className="text-muted-foreground mt-1 text-xs leading-5">
                          {interaction.description}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell verticalAlign="top">
                      <p className="text-muted-foreground text-xs leading-6 whitespace-pre-wrap">
                        {interaction.input}
                      </p>
                    </TableCell>
                    <TableCell verticalAlign="top" className="whitespace-normal">
                      <div className="prose prose-sm max-h-64 max-w-none overflow-y-auto text-sm/6">
                        <MessageResponse>{interaction.output}</MessageResponse>
                      </div>
                    </TableCell>
                    {canEdit ? (
                      <TableCell align="end" verticalAlign="top">
                        <div className="-my-1 flex justify-end gap-1">
                          <EditInteractionDialog interaction={interaction} />
                          <Button
                            variant="destructive-ghost"
                            size="sm"
                            onClick={() => {
                              confirmDelete(interaction);
                            }}
                            disabled={deleteInteraction.isPending}
                          >
                            Remove
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="text-muted-foreground py-10 text-center text-sm">
            No interactions yet. Create one to start streaming mocked responses.
          </div>
        )}
      </CardContent>
    </Card>
  );
};
