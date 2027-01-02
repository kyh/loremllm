"use client";

import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react";

import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";
import { orpc } from "#/orpc/browser.ts";
import { NewProjectDialog } from "./new-project-dialog.tsx";
import { openProject } from "./project.ts";

export const ProjectSwitcher = () => {
  const current = useQuery(orpc.organization.current.queryOptions());
  const list = useQuery(orpc.organization.list.queryOptions());
  const [isCreating, setIsCreating] = useState(false);

  const switchProject = useMutation({
    mutationFn: async (organizationId: string) =>
      await authClient.organization.setActive({ organizationId }),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: openProject,
  });

  if (!current.data) {
    return null;
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="max-w-24 min-[375px]:max-w-36 sm:max-w-56"
              aria-label={`Project: ${current.data.slug}`}
              loading={switchProject.isPending || switchProject.isSuccess}
            />
          }
        >
          <span className="truncate">{current.data.slug}</span>
          <ChevronsUpDownIcon aria-hidden data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-52">
          <DropdownMenuRadioGroup
            value={current.data.id}
            onValueChange={(organizationId: string) => {
              if (organizationId !== current.data.id) {
                switchProject.mutate(organizationId);
              }
            }}
          >
            {list.data?.projects.map(({ id, slug }) => (
              <DropdownMenuRadioItem key={id} value={id}>
                <span className="truncate">{slug}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              setIsCreating(true);
            }}
          >
            <PlusIcon aria-hidden />
            New project
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <NewProjectDialog open={isCreating} onOpenChange={setIsCreating} />
    </>
  );
};
