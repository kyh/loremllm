"use client";

import type { Dispatch } from "react";
import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import { Label } from "@repo/ui/components/label";
import { toast } from "@repo/ui/components/sonner";
import { Textarea } from "@repo/ui/components/textarea";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";

import type { RouterOutputs } from "@repo/contract";
import { orpc } from "#/orpc/browser.ts";
import type { EditorEvent, EditorState } from "./editor-state.ts";
import { writeDefinition } from "./editor-state.ts";
import { McpSection } from "./mcp-section.tsx";
import { newScenario } from "./scenario-draft.ts";
import { ScenarioRow } from "./scenario-row.tsx";
import { TestPanel } from "./test-panel.tsx";

type Mock = RouterOutputs["mock"]["byId"];

interface ScenarioEditorProps {
  mock: Mock;
  editor: EditorState;
  dispatch: Dispatch<EditorEvent>;
  isReadOnly: boolean;
}

const PublishBar = ({ dispatch, editor, mock }: Omit<ScenarioEditorProps, "isReadOnly">) => {
  const queryClient = useQueryClient();
  const isBehind = editor.version < mock.version;

  const load = () => {
    dispatch({ definition: mock.definition, type: "load", version: mock.version });
  };

  const publish = useMutation({
    ...orpc.mock.replace.mutationOptions(),
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: orpc.mock.byId.key() });
      toast.error(error.message || "Failed to publish");
    },
    onSuccess: (published) => {
      queryClient.setQueryData(orpc.mock.byId.queryKey({ input: { mock: mock.slug } }), published);
      void queryClient.invalidateQueries({ queryKey: orpc.mock.key() });
      dispatch({ definition: published.definition, type: "load", version: published.version });
      toast.success(`Published version ${published.version}`);
    },
  });

  const handlePublish = () => {
    const written = writeDefinition(mock.slug, editor);

    if (!written.ok) {
      toast.error(written.error);

      return;
    }

    publish.mutate({
      baseVersion: editor.version,
      definition: written.definition,
      mock: mock.slug,
    });
  };

  if (isBehind) {
    return (
      <div className="border-border bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
        <span>
          Version {mock.version} is out.
          {editor.edited ? " Loading it drops the changes you haven’t published." : ""}
        </span>
        <Button size="sm" variant="outline" onClick={load}>
          Load version {mock.version}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-muted-foreground text-sm">
        {editor.edited ? "Unpublished changes" : "No unpublished changes"}
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          className="lg:hidden"
          nativeButton={false}
          render={<a href="#test">Test</a>}
        />
        {editor.edited ? (
          <Button size="sm" variant="ghost" onClick={load} disabled={publish.isPending}>
            Discard
          </Button>
        ) : null}
        <Button
          size="sm"
          disabled={!editor.edited}
          loading={publish.isPending}
          onClick={handlePublish}
        >
          Publish
        </Button>
      </div>
    </div>
  );
};

export const ScenarioEditor = ({ dispatch, editor, isReadOnly, mock }: ScenarioEditorProps) => {
  const [answeredBy, setAnsweredBy] = useState<string | null>(null);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid gap-4">
        {isReadOnly ? null : <PublishBar mock={mock} editor={editor} dispatch={dispatch} />}
        <p className="text-muted-foreground text-xs">
          Scenarios are checked from top to bottom. The first match replies.
        </p>
        <ol className="border-border divide-border divide-y overflow-hidden rounded-lg border">
          {editor.scenarios.map((scenario, index) => {
            const name = scenario.view === "form" ? scenario.form.name : "";

            return (
              <ScenarioRow
                key={scenario.id}
                scenario={scenario}
                index={index}
                count={editor.scenarios.length}
                isOpen={editor.openId === scenario.id}
                isReadOnly={isReadOnly}
                isAnswering={answeredBy !== null && name === answeredBy}
                dispatch={dispatch}
              />
            );
          })}
          {editor.scenarios.length === 0 ? (
            <li className="text-muted-foreground px-4 py-8 text-center text-sm">
              {editor.mcp.trim() === ""
                ? "No scenarios yet, so every request gets a 404."
                : "No scenarios for model requests. The MCP server below has its own."}
            </li>
          ) : null}
        </ol>
        {isReadOnly ? null : (
          <Button
            variant="outline"
            className="w-fit"
            onClick={() => {
              dispatch({ scenario: newScenario("prompt", {}), type: "add" });
            }}
          >
            <PlusIcon data-icon="inline-start" />
            Add scenario
          </Button>
        )}
        <McpSection mcp={editor.mcp} isReadOnly={isReadOnly} dispatch={dispatch} />
        <details className="border-border rounded-lg border">
          <summary className="focus-visible:ring-ring/50 cursor-pointer rounded-lg px-4 py-3 text-sm outline-none focus-visible:ring-3">
            Mock options
          </summary>
          <div className="grid gap-1.5 px-4 pb-4">
            <Label htmlFor="mock-options" size="sm">
              What applies to every scenario, as JSON: description, model, seed, stream and pricing.
            </Label>
            <Textarea
              id="mock-options"
              variant="code"
              className="min-h-32"
              spellCheck={false}
              readOnly={isReadOnly}
              value={editor.options}
              onChange={(event) => {
                dispatch({ options: event.target.value, type: "options" });
              }}
            />
          </div>
        </details>
      </div>
      <TestPanel slug={mock.slug} editor={editor} onAnswered={setAnsweredBy} />
    </div>
  );
};
