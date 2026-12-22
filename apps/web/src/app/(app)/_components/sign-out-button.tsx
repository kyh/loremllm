"use client";

import { useRouter } from "next/navigation";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation } from "@tanstack/react-query";

import { authClient } from "#/lib/auth-client.ts";

export const SignOutButton = () => {
  const router = useRouter();

  const signOut = useMutation({
    mutationFn: async () => await authClient.signOut(),
    onError: () => {
      toast.error("Failed to sign out");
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
