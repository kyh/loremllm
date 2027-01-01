"use client";

import type { SubmitEvent } from "react";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { orpc } from "#/orpc/browser.ts";
import { useDraft } from "#/lib/draft.ts";
import { emptyInteractionDraft, parseInteractionDraft } from "./interaction-draft.ts";

interface InteractionFormProps {
  collectionId: string;
}

export const InteractionForm = ({ collectionId }: InteractionFormProps) => {
  const queryClient = useQueryClient();
  const { draft: form, field, reset } = useDraft(emptyInteractionDraft);

  const createInteraction = useMutation({
    ...orpc.interaction.create.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to save interaction");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.collection.key() });
      reset();
      toast.success("Mock interaction saved");
    },
  });

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const draft = parseInteractionDraft(form);

    if (!draft.ok) {
      toast.error(draft.error);

      return;
    }

    createInteraction.mutate({
      ...draft.value,
      collectionId,
      description: draft.value.description || undefined,
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add new mock response</CardTitle>
        <CardDescription>Create a new mock interaction for this collection.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="grid gap-3 md:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <Label htmlFor="interaction-title">Title</Label>
            <Input
              id="interaction-title"
              placeholder="Weather in San Francisco"
              {...field("title")}
              required
            />
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor="interaction-description">Description (optional)</Label>
            <Textarea
              id="interaction-description"
              placeholder="A brief description of this mock interaction."
              {...field("description")}
              rows={3}
            />
          </div>
          <div className="grid content-start gap-1.5 md:col-span-1">
            <Label htmlFor="interaction-input">Input (User Query)</Label>
            <Textarea
              id="interaction-input"
              placeholder="What’s the weather like in San Francisco?"
              {...field("input")}
              rows={4}
              required
            />
            <p className="text-muted-foreground text-xs">
              The user input matched using semantic search.
            </p>
          </div>
          <div className="grid content-start gap-1.5 md:col-span-1">
            <Label htmlFor="interaction-output">Output (Response)</Label>
            <Textarea
              id="interaction-output"
              placeholder="It’s 72°F and sunny along the bay."
              {...field("output")}
              rows={5}
              required
            />
            <p className="text-muted-foreground text-xs">
              Supports markdown formatting for richer answers.
            </p>
          </div>
          <div className="flex justify-end md:col-span-2">
            <Button type="submit" loading={createInteraction.isPending}>
              Save mock response
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};
