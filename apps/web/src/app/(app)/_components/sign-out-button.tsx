"use client";

import { useRouter } from "next/navigation";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation } from "@tanstack/react-query";

import { authClient } from "#/lib/auth-client.ts";
import { authFailureOf } from "#/lib/auth-failure.ts";

export const SignOutButton = () => {
  const router = useRouter();

  const signOut = useMutation({
    mutationFn: async () => await authClient.signOut(),
    networkMode: "always",
    onError: (error) => {
      toast.error(authFailureOf(error).message);
    },
    onSuccess: () => {
      router.replace("/auth/login");
      router.refresh();
    },
  });

  return (
    <Button
      variant="ghost"
      size="sm"
      loading={signOut.isPending || signOut.isSuccess}
      onClick={() => {
        signOut.mutate();
      }}
    >
      Sign out
    </Button>
  );
};
