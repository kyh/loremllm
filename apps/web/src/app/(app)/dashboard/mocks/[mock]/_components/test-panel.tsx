"use client";

import type { SubmitEvent } from "react";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { toast } from "@repo/ui/components/sonner";
import { Textarea } from "@repo/ui/components/textarea";
import { useMutation } from "@tanstack/react-query";

import { useDraft } from "#/lib/draft.ts";
import { orpc } from "#/orpc/browser.ts";
import type { EditorState } from "./editor-state.ts";
import { writeDefinition } from "./editor-state.ts";
import { DraftError, parseJson } from "./fields.ts";
import { readLog } from "./request-log.ts";
import { Parts, Trace } from "./request-view.tsx";

interface TestPanelProps {
  slug: string;
  editor: EditorState;
  onAnswered: (scenario: string | null) => void;
}

const emptyTest = { output: "{}", prompt: "", system: "", tool: "" };

const readToolResult = ({ output, tool }: typeof emptyTest) => {
  if (tool === "") {
    return { ok: true } as const;
  }

  try {
    return { ok: true, value: { name: tool, output: parseJson(output, "The result") } } as const;
  } catch (error) {
    if (error instanceof DraftError) {
      return { error: error.message, ok: false } as const;
    }

    throw error;
  }
};

/** Sends a prompt to the draft, published or not. */
export const TestPanel = ({ editor, onAnswered, slug }: TestPanelProps) => {
  const { draft, field } = useDraft(emptyTest);

  const testMock = useMutation({
    ...orpc.mock.test.mutationOptions(),
    onError: (error) => {
      onAnswered(null);
      toast.error(error.message || "Failed to test the mock");
    },
    onSuccess: (log) => {
      onAnswered(readLog(log).scenario);
    },
  });

  const log = testMock.data === undefined ? undefined : readLog(testMock.data);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const written = writeDefinition(slug, editor);
    const toolResult = readToolResult(draft);

    if (!written.ok || !toolResult.ok) {
      toast.error(written.ok ? toolResult.error : written.error);

      return;
    }

    testMock.mutate({
      definition: written.definition,
      prompt: draft.prompt,
      system: draft.system || undefined,
      toolResult: toolResult.value,
    });
  };

  return (
    <section
      id="test"
      aria-label="Test"
      className="border-border grid scroll-mt-28 content-start gap-4 rounded-lg border p-4"
    >
      <form onSubmit={handleSubmit} className="grid gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="test-prompt">Test the draft</Label>
          <Textarea
            id="test-prompt"
            rows={2}
            className="min-h-0"
            placeholder="Where is my order?"
            {...field("prompt")}
          />
        </div>
        <details className="text-sm">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-xs">
            System prompt and tool result
          </summary>
          <div className="grid gap-3 pt-3">
            <div className="grid gap-1.5">
              <Label htmlFor="test-system" size="sm">
                System prompt
              </Label>
              <Input id="test-system" {...field("system")} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="test-tool" size="sm">
                End with the result of this tool
              </Label>
              <Input id="test-tool" placeholder="lookupOrder" {...field("tool")} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="test-output" size="sm">
                Result, as JSON
              </Label>
              <Textarea
                id="test-output"
                rows={2}
                variant="code"
                className="min-h-0"
                spellCheck={false}
                {...field("output")}
              />
            </div>
          </div>
        </details>
        <Button type="submit" variant="outline" loading={testMock.isPending}>
          Test
        </Button>
      </form>
      <p aria-live="polite" className="sr-only">
        {log ? `Answered by ${log.scenario ?? "no scenario"}` : ""}
      </p>
      {log ? (
        <div className="border-border/60 grid gap-4 border-t pt-4">
          {log.error === undefined ? null : <p className="text-destructive text-sm">{log.error}</p>}
          {log.parts.length > 0 ? (
            <div className="grid gap-2">
              <h4 className="text-muted-foreground text-xs font-medium">
                Reply{log.result === null ? "" : `: ${log.result}, picked by weight`}
              </h4>
              <Parts parts={log.parts} />
            </div>
          ) : null}
          <div className="grid gap-2">
            <h4 className="text-muted-foreground text-xs font-medium">Scenarios, in order</h4>
            <Trace trace={log.trace} answeredBy={log.scenario} />
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          Send a prompt to see which scenario answers, and why the others don’t. Nothing is
          published.
        </p>
      )}
    </section>
  );
};
