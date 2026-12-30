"use client";

import type { SubmitEvent } from "react";
import { useState } from "react";
import { alertDialog } from "@repo/ui/lib/alert-dialog";
import { CodeBlock, CodeBlockCopyButton } from "@repo/ui/components/ai-elements/code-block";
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
import type { ApiKeyScope } from "@repo/contract/api-key/api-key-schema";
import { API_KEY_SCOPES } from "@repo/contract/api-key/api-key-schema";
import { orpc } from "#/orpc/browser.ts";
import { useCan } from "../../../_components/project.ts";
import { LoadFailed, Loading } from "../../_components/load-state.tsx";

type ApiKey = RouterOutputs["apiKey"]["list"][number];

const SCOPE_TEXT = {
  "keys:write": "Create and revoke keys",
  "mocks:call": "Call private mocks",
  "mocks:write": "Create, change and delete mocks",
  "requests:read": "Read the requests mocks answered",
} satisfies Record<ApiKeyScope, string>;

const CreateKeyForm = ({ onCreated }: { onCreated: (key: string) => void }) => {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiKeyScope[]>(["mocks:call"]);

  const createKey = useMutation({
    ...orpc.apiKey.create.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to create the key");
    },
    onSuccess: ({ key }) => {
      void queryClient.invalidateQueries({ queryKey: orpc.apiKey.key() });
      onCreated(key);
    },
  });

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (scopes.length === 0) {
      toast.error("Pick what the key can do");

      return;
    }

    createKey.mutate({ name, scopes });
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="key-name">Name</Label>
        <Input
          id="key-name"
          placeholder="CI"
          required
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </div>
      <fieldset className="grid gap-2">
        <legend className="pb-2 text-sm font-medium">It can</legend>
        {API_KEY_SCOPES.map((scope) => (
          <label key={scope} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-foreground mt-0.5 size-4 shrink-0"
              checked={scopes.includes(scope)}
              onChange={(event) => {
                setScopes(
                  event.target.checked
                    ? [...scopes, scope]
                    : scopes.filter((item) => item !== scope),
                );
              }}
            />
            <span>
              {SCOPE_TEXT[scope]} <code className="text-muted-foreground text-xs">{scope}</code>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex justify-end">
        <Button type="submit" loading={createKey.isPending}>
          Create key
        </Button>
      </div>
    </form>
  );
};

const CreateKeyDialog = () => {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);

        if (next) {
          setCreated(null);
        }
      }}
    >
      <DialogTrigger render={<Button size="sm" />}>New key</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{created === null ? "New key" : "Copy your key"}</DialogTitle>
          <DialogDescription>
            {created === null
              ? "Send it to your mocks in place of a provider’s key."
              : "This is the only time it’s shown. Keep it somewhere safe."}
          </DialogDescription>
        </DialogHeader>
        {created === null ? (
          <CreateKeyForm onCreated={setCreated} />
        ) : (
          <div className="grid min-w-0 gap-4">
            <CodeBlock code={created} language="bash">
              <CodeBlockCopyButton />
            </CodeBlock>
            <div className="flex justify-end">
              <Button
                onClick={() => {
                  setOpen(false);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const KeyRow = ({ apiKey }: { apiKey: ApiKey }) => {
  const queryClient = useQueryClient();

  const revokeKey = useMutation({
    ...orpc.apiKey.revoke.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to revoke the key");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.apiKey.key() });
      toast.success("Key revoked");
    },
  });

  const confirmRevoke = () => {
    alertDialog.open(`Revoke "${apiKey.name}"?`, {
      action: {
        label: "Revoke",
        onClick: async () => {
          await revokeKey.mutateAsync({ id: apiKey.id });
        },
      },
      description: "Whatever uses it stops working at once. This can't be undone.",
    });
  };

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <p className="truncate text-sm font-medium">{apiKey.name}</p>
        <p className="text-muted-foreground text-xs">
          <code>{apiKey.start}…</code> · {apiKey.scopes.join(", ")}
        </p>
        <p suppressHydrationWarning className="text-muted-foreground text-xs">
          {apiKey.lastUsedAt === null ? "Never used" : `Last used ${day.format(apiKey.lastUsedAt)}`}
        </p>
      </div>
      <Button
        variant="destructive-ghost"
        size="sm"
        disabled={revokeKey.isPending}
        onClick={confirmRevoke}
      >
        Revoke
      </Button>
    </li>
  );
};

const KeyList = () => {
  const keys = useQuery(orpc.apiKey.list.queryOptions());

  if (keys.isPending) {
    return <Loading />;
  }

  if (keys.isError) {
    return (
      <LoadFailed
        title="Failed to load keys"
        message={keys.error.message}
        onRetry={() => {
          void keys.refetch();
        }}
      />
    );
  }

  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h2 className="text-sm font-medium">Keys</h2>
          <p className="text-muted-foreground text-sm">
            Private mocks and the REST API ask for one.
          </p>
        </div>
        <CreateKeyDialog />
      </div>
      {keys.data.length === 0 ? (
        <p className="text-muted-foreground border-border rounded-lg border px-4 py-8 text-center text-sm">
          No keys yet.
        </p>
      ) : (
        <ul className="border-border divide-border divide-y rounded-lg border">
          {keys.data.map((apiKey) => (
            <KeyRow key={apiKey.id} apiKey={apiKey} />
          ))}
        </ul>
      )}
    </section>
  );
};

export const ApiKeys = () => {
  const canManage = useCan("keys:write");

  return canManage ? <KeyList /> : null;
};
