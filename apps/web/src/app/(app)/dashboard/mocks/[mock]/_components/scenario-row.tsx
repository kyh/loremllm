"use client";

import type { Dispatch, DragEvent, KeyboardEvent } from "react";
import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { Textarea } from "@repo/ui/components/textarea";
import { ChevronDownIcon, GripVerticalIcon } from "lucide-react";

import type { EditorEvent } from "./editor-state.ts";
import { DraftError } from "./fields.ts";
import type { ScenarioDraft } from "./scenario-draft.ts";
import { asJson, readScenario, summarize, writeScenario } from "./scenario-draft.ts";
import { ScenarioFormFields } from "./scenario-form.tsx";

const DRAG_TYPE = "application/x-loremllm-scenario";

interface ScenarioRowProps {
  scenario: ScenarioDraft;
  index: number;
  count: number;
  isOpen: boolean;
  isReadOnly: boolean;
  /** Whether the last test was answered by this one. */
  isAnswering: boolean;
  dispatch: Dispatch<EditorEvent>;
}

const switchView = (scenario: ScenarioDraft) => {
  const next =
    scenario.view === "form"
      ? asJson(scenario)
      : readScenario(writeScenario(scenario), scenario.id);

  if (next.view === scenario.view) {
    throw new DraftError("The form has no inputs for something this scenario says");
  }

  return next;
};

const JsonView = ({
  onChange,
  scenario,
}: {
  scenario: Extract<ScenarioDraft, { view: "json" }>;
  onChange: (scenario: ScenarioDraft) => void;
}) => (
  <Textarea
    aria-label="Scenario as JSON"
    variant="code"
    className="min-h-64"
    spellCheck={false}
    value={scenario.json}
    onChange={(event) => {
      onChange({ ...scenario, json: event.target.value });
    }}
  />
);

export const ScenarioRow = ({
  count,
  dispatch,
  index,
  isAnswering,
  isOpen,
  isReadOnly,
  scenario,
}: ScenarioRowProps) => {
  const [isTarget, setIsTarget] = useState(false);
  const { conditions, name, reply } = summarize(scenario);
  const title = name === "" ? `Scenario ${index + 1}` : name;
  const panelId = `${scenario.id}-panel`;

  const change = (changed: ScenarioDraft) => {
    dispatch({ scenario: changed, type: "change" });
  };

  const handleSwitch = () => {
    try {
      change(switchView(scenario));
    } catch (error) {
      if (!(error instanceof DraftError)) {
        throw error;
      }

      toast.error(error.message);
    }
  };

  const handleKey = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key] ?? 0;
    const to = index + step;

    if (step !== 0 && to >= 0 && to < count) {
      event.preventDefault();
      dispatch({ id: scenario.id, to, type: "move" });
    }
  };

  const handleDragOver = (event: DragEvent) => {
    if (event.dataTransfer.types.includes(DRAG_TYPE)) {
      event.preventDefault();
      setIsTarget(true);
    }
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a drop target; the handle moves the row by keyboard
    <li
      data-target={isTarget}
      data-answering={isAnswering}
      className="data-[answering=true]:bg-primary/5 data-[target=true]:bg-muted relative"
      onDragOver={handleDragOver}
      onDragLeave={() => {
        setIsTarget(false);
      }}
      onDrop={(event) => {
        setIsTarget(false);
        dispatch({ id: event.dataTransfer.getData(DRAG_TYPE), to: index, type: "move" });
      }}
    >
      <div className="flex items-center gap-1 pr-2 pl-1">
        {isReadOnly ? null : (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            draggable
            aria-label={`Move ${title}. Use the arrow keys, or drag it`}
            className="cursor-grab"
            onKeyDown={handleKey}
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, scenario.id);
              event.dataTransfer.effectAllowed = "move";
            }}
          >
            <GripVerticalIcon />
          </Button>
        )}
        <Button
          type="button"
          variant="row"
          aria-expanded={isOpen}
          aria-controls={panelId}
          className="grid min-w-0 flex-1 grid-cols-1 justify-start gap-x-4 gap-y-1 sm:grid-cols-2"
          onClick={() => {
            dispatch({ id: isOpen ? null : scenario.id, type: "open" });
          }}
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{title}</span>
            <span className="text-muted-foreground block truncate text-xs">
              {conditions.length === 0 ? "Any request" : conditions.join(" · ")}
            </span>
          </span>
          <span className="text-muted-foreground min-w-0 self-center truncate text-sm">
            {reply}
          </span>
        </Button>
        <ChevronDownIcon
          aria-hidden
          data-open={isOpen}
          className="text-muted-foreground size-4 shrink-0 transition-transform data-[open=true]:rotate-180"
        />
      </div>
      {isOpen ? (
        <div id={panelId} className="border-border/60 grid gap-4 border-t px-4 py-4">
          <fieldset disabled={isReadOnly} className="contents">
            {scenario.view === "json" ? (
              <JsonView scenario={scenario} onChange={change} />
            ) : (
              <ScenarioFormFields
                form={scenario.form}
                onChange={(form) => {
                  change({ ...scenario, form });
                }}
              />
            )}
          </fieldset>
          {isReadOnly ? null : (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-[calc(var(--pad-label)+var(--edge))]"
                onClick={handleSwitch}
              >
                {scenario.view === "form" ? "Edit as JSON" : "Edit as a form"}
              </Button>
              <Button
                type="button"
                variant="destructive-ghost"
                size="sm"
                className="-mr-[calc(var(--pad-label)+var(--edge))]"
                onClick={() => {
                  dispatch({ id: scenario.id, type: "remove" });
                }}
              >
                Remove scenario
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
};
