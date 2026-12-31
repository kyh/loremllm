"use client";

import type { SubmitEvent } from "react";
import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { toast } from "@repo/ui/components/sonner";
import { useMutation } from "@tanstack/react-query";

import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";
import { openProject } from "./project.ts";

const NewProjectForm = () => {
  const [slug, setSlug] = useState("");

  const createProject = useMutation({
    mutationFn: async () => await authClient.organization.create({ name: slug, slug }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: openProject,
  });

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    createProject.mutate();
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="project-slug">Name</Label>
        <Input
          id="project-slug"
          placeholder="acme"
          required
          maxLength={60}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          title="Lowercase letters, numbers and single hyphens"
          value={slug}
          onChange={(event) => {
            setSlug(event.target.value);
          }}
        />
        <p className="text-muted-foreground text-xs">
          It’s part of every mock’s address: <code>/m/{slug === "" ? "acme" : slug}/…</code>
        </p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={createProject.isPending || createProject.isSuccess}>
          Create project
        </Button>
      </div>
    </form>
  );
};

interface NewProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const NewProjectDialog = ({ onOpenChange, open }: NewProjectDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>A project has its own mocks, keys and members.</DialogDescription>
      </DialogHeader>
      <NewProjectForm />
    </DialogContent>
  </Dialog>
);
