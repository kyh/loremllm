"use client";

import type { SubmitEvent } from "react";
import { alertDialog } from "@repo/ui/lib/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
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

import type { RouterOutputs } from "@repo/contract";
import { useDraft } from "#/lib/draft.ts";
import { orpc } from "#/orpc/browser.ts";
import { forgetDeletedCollection } from "./collection-cache.ts";
import { CollectionChatDrawer } from "./collection-chat-drawer.tsx";
import { parseCollectionSettings, settingsDraftFromCollection } from "./collection-draft.ts";

type Collection = RouterOutputs["collection"]["byId"];

interface CollectionSettingsProps {
  canEdit: boolean;
  collection: Collection;
  onDeleted: () => void;
}

export const CollectionSettings = ({ canEdit, collection, onDeleted }: CollectionSettingsProps) => {
  const queryClient = useQueryClient();

  const { draft, field } = useDraft(settingsDraftFromCollection(collection));

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: orpc.collection.key() });
  };

  const updateCollection = useMutation({
    ...orpc.collection.update.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to update collection");
    },
    onSuccess: () => {
      invalidate();
      toast.success("Collection updated");
    },
  });

  const updateVisibility = useMutation({
    ...orpc.collection.update.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to change visibility");
    },
    onSuccess: (_data, { isPublic }) => {
      invalidate();
      toast.success(isPublic === true ? "Collection is now public" : "Collection is now private");
    },
  });

  const deleteCollection = useMutation({
    ...orpc.collection.delete.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to delete collection");
    },
    onSuccess: async (_data, { collectionId }) => {
      onDeleted();
      toast.success("Collection deleted");
      await forgetDeletedCollection(queryClient, collectionId);
    },
  });

  const handleUpdate = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const settings = parseCollectionSettings(draft);

    if (!settings.ok) {
      toast.error(settings.error);

      return;
    }

    updateCollection.mutate({ ...settings.value, collectionId: collection.id });
  };

  const handleToggleVisibility = () => {
    updateVisibility.mutate({
      collectionId: collection.id,
      isPublic: !collection.isPublic,
    });
  };

  const confirmDelete = () => {
    alertDialog.open(`Delete "${collection.name ?? "this collection"}"?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await deleteCollection.mutateAsync({ collectionId: collection.id });
        },
      },
      description:
        "All mock interactions in this collection will be deleted and its endpoint will stop responding.",
    });
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CardTitle>{collection.name}</CardTitle>
            <Badge variant={collection.isPublic ? "default" : "outline"}>
              {collection.isPublic ? "Public" : "Private"}
            </Badge>
          </div>
          {collection.description !== null && collection.description !== "" ? (
            <CardDescription>{collection.description}</CardDescription>
          ) : null}
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            <span>Collection ID:</span>
            <span className="bg-muted rounded px-2 py-1 font-mono">{collection.publicId}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <CollectionChatDrawer
            collectionId={collection.publicId}
            collectionName={collection.name ?? "Untitled Collection"}
          />
          {canEdit ? (
            <Button
              variant="destructive-ghost"
              size="sm"
              onClick={confirmDelete}
              disabled={deleteCollection.isPending}
            >
              Delete
            </Button>
          ) : null}
        </div>
      </CardHeader>
      {canEdit ? (
        <CardContent className="space-y-4">
          <form onSubmit={handleUpdate} className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="collection-name">Collection name</Label>
              <Input
                id="collection-name"
                placeholder="My new collection"
                {...field("name")}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="collection-min-similarity">Match threshold (%)</Label>
              <Input
                id="collection-min-similarity"
                type="number"
                min={0}
                max={100}
                step={1}
                {...field("minSimilarityPercent")}
              />
              <p className="text-muted-foreground text-xs">
                Queries below this similarity return a 404 instead of the best match. 0 disables.
              </p>
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="collection-description">Description (optional)</Label>
              <Textarea
                id="collection-description"
                placeholder="A brief description of what this collection does."
                {...field("description")}
                rows={3}
              />
            </div>
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" loading={updateCollection.isPending}>
                Update collection
              </Button>
            </div>
          </form>
          <div className="border-border/60 flex flex-col gap-2 rounded-md border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <p className="text-sm font-medium">
                {collection.isPublic ? "Publicly accessible" : "Private collection"}
              </p>
              <p className="text-muted-foreground text-xs">
                {collection.isPublic
                  ? "Anyone with the collection ID can query this endpoint."
                  : "Only this project’s members can preview it. Make it public to use the endpoint from your app."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleToggleVisibility}
              loading={updateVisibility.isPending}
            >
              {collection.isPublic ? "Make private" : "Make public"}
            </Button>
          </div>
        </CardContent>
      ) : null}
    </Card>
  );
};
