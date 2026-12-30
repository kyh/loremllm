"use client";

import type { SubmitEvent } from "react";
import { useState } from "react";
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
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Spinner } from "@repo/ui/components/spinner";
import { Textarea } from "@repo/ui/components/textarea";
import { toast } from "@repo/ui/components/sonner";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { useDraft } from "#/lib/draft.ts";
import { orpc } from "#/orpc/browser.ts";
import { useCan } from "../../_components/project.ts";
import { emptyCollectionDraft, parseNewCollection } from "./collection-draft.ts";
import { CollectionSettings } from "./collection-settings.tsx";
import { EndpointCard } from "./endpoint-card.tsx";
import { InteractionForm } from "./interaction-form.tsx";
import { InteractionsTable } from "./interactions-table.tsx";
import { NothingYet } from "./load-state.tsx";

const emptyCollectionList: RouterOutputs["collection"]["list"] = [];

interface CreateCollectionFormProps {
  onCreated: (collectionId: string) => void;
}

const CreateCollectionForm = ({ onCreated }: CreateCollectionFormProps) => {
  const queryClient = useQueryClient();
  const { draft, field, reset } = useDraft(emptyCollectionDraft);

  const createCollection = useMutation({
    ...orpc.collection.create.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to create collection");
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: orpc.collection.list.key() });
      reset();
      toast.success("Collection created");
      onCreated(data.id);
    },
  });

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const collection = parseNewCollection(draft);

    if (!collection.ok) {
      toast.error(collection.error);

      return;
    }

    createCollection.mutate(collection.value);
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="new-collection-name">Collection name</Label>
        <Input
          id="new-collection-name"
          placeholder="My new collection"
          {...field("name")}
          required
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="new-collection-description">Description (optional)</Label>
        <Textarea
          id="new-collection-description"
          placeholder="A brief description of what this collection does."
          {...field("description")}
          rows={3}
        />
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={createCollection.isPending}>
          Create collection
        </Button>
      </div>
    </form>
  );
};

const CreateCollectionDialog = ({ onCreated }: CreateCollectionFormProps) => {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>New</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New collection</DialogTitle>
          <DialogDescription>
            A collection groups the mock interactions behind a single endpoint.
          </DialogDescription>
        </DialogHeader>
        <CreateCollectionForm
          onCreated={(collectionId) => {
            setOpen(false);
            onCreated(collectionId);
          }}
        />
      </DialogContent>
    </Dialog>
  );
};

export const MockDashboard = () => {
  const canEdit = useCan("mocks:write");
  const collectionListQuery = useQuery(orpc.collection.list.queryOptions());
  const collections = collectionListQuery.data ?? emptyCollectionList;
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);

  const activeCollectionId = collections.some((item) => item.id === selectedCollectionId)
    ? selectedCollectionId
    : (collections[0]?.id ?? null);

  const selectedCollectionQuery = useQuery(
    orpc.collection.byId.queryOptions({
      input:
        activeCollectionId !== null && activeCollectionId !== ""
          ? { collectionId: activeCollectionId }
          : skipToken,
    }),
  );

  const collection = selectedCollectionQuery.data;

  if (collectionListQuery.isPending) {
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (collectionListQuery.isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Failed to load collections</CardTitle>
          <CardDescription>{collectionListQuery.error.message}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            onClick={() => {
              void collectionListQuery.refetch();
            }}
          >
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!collections.length && !canEdit) {
    return <NothingYet>No collections yet. An editor of this project can add one.</NothingYet>;
  }

  if (!collections.length) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Create your first collection</CardTitle>
          <CardDescription>
            A collection groups the mock interactions behind a single endpoint.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateCollectionForm onCreated={setSelectedCollectionId} />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <aside className="w-full shrink-0 lg:w-64">
        <div className="flex items-center justify-between gap-2 pb-3">
          <h2 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            Collections
          </h2>
          {canEdit ? <CreateCollectionDialog onCreated={setSelectedCollectionId} /> : null}
        </div>
        <nav className="flex flex-col gap-1">
          {collections.map((item) => (
            <Button
              key={item.id}
              variant="nav"
              aria-current={item.id === activeCollectionId ? "true" : undefined}
              onClick={() => {
                setSelectedCollectionId(item.id);
              }}
            >
              <span className="truncate">{item.name ?? "Untitled"}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                {item.isPublic ? <Badge variant="outline">Public</Badge> : null}
                <span className="text-muted-foreground text-xs tabular-nums">
                  {item.interactionCount}
                </span>
              </span>
            </Button>
          ))}
        </nav>
      </aside>

      <div className="min-w-0 flex-1">
        {collection ? (
          <div className="flex flex-col gap-4">
            <CollectionSettings
              key={collection.id}
              canEdit={canEdit}
              collection={collection}
              onDeleted={() => {
                setSelectedCollectionId(null);
              }}
            />
            <EndpointCard publicId={collection.publicId} isPublic={collection.isPublic} />
            {canEdit ? <InteractionForm collectionId={collection.id} /> : null}
            <InteractionsTable canEdit={canEdit} interactions={collection.interactions} />
          </div>
        ) : (
          <div className="flex justify-center py-20">
            <Spinner />
          </div>
        )}
      </div>
    </div>
  );
};
