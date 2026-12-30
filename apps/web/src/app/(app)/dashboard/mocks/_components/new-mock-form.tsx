"use client";

import type { SubmitEvent } from "react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { orpc } from "#/orpc/browser.ts";
import type { TemplateName } from "./mock-templates.ts";
import { MOCK_TEMPLATES } from "./mock-templates.ts";

type Source = TemplateName | "recordings";

const RECORDINGS = {
  hint: "Files that loremllm record saved on your machine",
  label: "From recordings",
  slug: "recorded",
};

const TEMPLATE_NAMES: TemplateName[] = ["blank", "support", "rag", "coding", "extraction"];

const SOURCES: Source[] = [...TEMPLATE_NAMES, "recordings"];

const sourceOf = (source: Source) =>
  source === "recordings" ? RECORDINGS : MOCK_TEMPLATES[source];

const definitionFrom = async (source: Source, slug: string, files: File[]) => {
  if (source !== "recordings") {
    return { ...MOCK_TEMPLATES[source].definition, slug };
  }

  const { mockFromFiles } = await import("loremllm/recordings");

  const contents = await Promise.all(
    files.map(async (file) => ({ name: file.name, text: await file.text() })),
  );

  return await mockFromFiles(slug, contents);
};

export const NewMockForm = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [source, setSource] = useState<Source>("blank");
  const [slug, setSlug] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const { slug: suggested } = sourceOf(source);

  const createMock = useMutation({
    ...orpc.mock.create.mutationOptions(),
    onError: (error) => {
      toast.error(error.message || "Failed to create the mock");
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: orpc.mock.list.key() });
      toast.success("Mock created");
      router.push(`/dashboard/mocks/${created.slug}`);
    },
  });

  const readSource = useMutation({
    mutationFn: async () => await definitionFrom(source, slug || suggested, files),
    onError: (error) => {
      toast.error(error.message);
    },
    onSuccess: (definition) => {
      createMock.mutate({ definition });
    },
  });

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    readSource.mutate();
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="pb-2 text-sm font-medium">Start from</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {SOURCES.map((name) => (
            <label
              key={name}
              className="hover:bg-muted has-checked:border-foreground has-focus-visible:ring-ring/50 border-border flex cursor-pointer flex-col gap-0.5 rounded-md border p-3 has-focus-visible:ring-3"
            >
              <input
                type="radio"
                name="template"
                value={name}
                checked={name === source}
                onChange={() => {
                  setSource(name);
                }}
                className="sr-only"
              />
              <span className="text-sm font-medium">{sourceOf(name).label}</span>
              <span className="text-muted-foreground text-xs">{sourceOf(name).hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {source === "recordings" && (
        <div className="grid gap-1.5">
          <Label htmlFor="new-mock-recordings">Recordings</Label>
          <Input
            id="new-mock-recordings"
            type="file"
            accept=".json,application/json"
            multiple
            required
            onChange={(event) => {
              setFiles([...(event.target.files ?? [])]);
            }}
          />
          <p className="text-muted-foreground text-xs">
            Pick every file in one mock&apos;s folder of <code>loremllm/recordings</code>. The
            prompts and replies in them become scenarios that your project can read.
          </p>
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="new-mock-slug">Name</Label>
        <Input
          id="new-mock-slug"
          placeholder={suggested}
          value={slug}
          pattern="[a-z0-9][a-z0-9\-]*"
          title="Lowercase letters, numbers and hyphens"
          onChange={(event) => {
            setSlug(event.target.value);
          }}
        />
        <p className="text-muted-foreground text-xs">
          Lowercase letters, numbers and hyphens. It becomes part of the address and can&apos;t be
          changed.
        </p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={readSource.isPending || createMock.isPending}>
          Create mock
        </Button>
      </div>
    </form>
  );
};
