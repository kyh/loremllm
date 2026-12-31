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

const TEMPLATE_NAMES: TemplateName[] = ["blank", "support", "rag", "coding", "extraction"];

export const NewMockForm = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [template, setTemplate] = useState<TemplateName>("blank");
  const [slug, setSlug] = useState("");
  const { definition, slug: suggested } = MOCK_TEMPLATES[template];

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

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    createMock.mutate({ definition: { ...definition, slug: slug || suggested } });
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="pb-2 text-sm font-medium">Start from</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {TEMPLATE_NAMES.map((name) => (
            <label
              key={name}
              className="hover:bg-muted has-checked:border-foreground has-focus-visible:ring-ring/50 border-border flex cursor-pointer flex-col gap-0.5 rounded-md border p-3 has-focus-visible:ring-3"
            >
              <input
                type="radio"
                name="template"
                value={name}
                checked={name === template}
                onChange={() => {
                  setTemplate(name);
                }}
                className="sr-only"
              />
              <span className="text-sm font-medium">{MOCK_TEMPLATES[name].label}</span>
              <span className="text-muted-foreground text-xs">{MOCK_TEMPLATES[name].hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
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
        <Button type="submit" loading={createMock.isPending}>
          Create mock
        </Button>
      </div>
    </form>
  );
};
