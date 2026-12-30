import type { Permission } from "@repo/contract/organization/organization-schema";
import { useQuery } from "@tanstack/react-query";

import { orpc } from "#/orpc/browser.ts";

/**
 * Whether the signed-in member's role allows `permission` in the current project. False until the
 * project loads. It only decides what a page offers: the API checks the role itself.
 */
export const useCan = (permission: Permission) => {
  const project = useQuery(orpc.organization.current.queryOptions());

  return project.data?.permissions.includes(permission) ?? false;
};

/**
 * Loads a page of the current project afresh, dropping everything cached of the last one. A login
 * waiting for approval stays open, now for this project.
 */
export const openProject = () => {
  if (window.location.pathname === "/dashboard/cli") {
    window.location.reload();
  } else {
    window.location.assign("/dashboard/mocks");
  }
};
