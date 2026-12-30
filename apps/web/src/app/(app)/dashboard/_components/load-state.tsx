"use client";

import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { Spinner } from "@repo/ui/components/spinner";

export const Loading = () => (
  <div className="flex justify-center py-20">
    <Spinner />
  </div>
);

interface LoadFailedProps {
  title: string;
  message: string;
  onRetry: () => void;
}

export const LoadFailed = ({ message, onRetry, title }: LoadFailedProps) => (
  <Card>
    <CardHeader>
      <CardTitle>{title}</CardTitle>
      <CardDescription>{message}</CardDescription>
    </CardHeader>
    <CardContent>
      <Button onClick={onRetry}>Retry</Button>
    </CardContent>
  </Card>
);

/** An empty list, for someone who can't add to it. */
export const NothingYet = ({ children }: { children: string }) => (
  <p className="text-muted-foreground border-border rounded-lg border px-4 py-8 text-center text-sm">
    {children}
  </p>
);
