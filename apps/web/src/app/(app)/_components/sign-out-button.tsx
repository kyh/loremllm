"use client";

import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation } from "@tanstack/react-query";

import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";

export const SignOutButton = () => {
  const signOut = useMutation({
    mutationFn: async () => await authClient.signOut(),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: () => {
      window.location.assign("/auth/login");
    },
  });

  return (
    <Button
      variant="ghost"
      size="sm"
      className="-mr-[calc(var(--pad-label)+var(--edge))]"
      loading={signOut.isPending || signOut.isSuccess}
      onClick={() => {
        signOut.mutate();
      }}
    >
      Sign out
    </Button>
  );
};
