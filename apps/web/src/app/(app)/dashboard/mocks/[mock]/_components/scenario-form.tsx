"use client";

import { useId } from "react";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { PlusIcon, XIcon } from "lucide-react";

import { Choice } from "../../../_components/choice.tsx";
import { FieldInputs } from "./field-inputs.tsx";
import type { PartDraft, ReplyMode, ResultDraft, ScenarioForm } from "./scenario-draft.ts";
import { newPart, newResult } from "./scenario-draft.ts";
import type { ConditionName, PartName } from "./scenario-kinds.ts";
import { CONDITION_KINDS, PART_KINDS } from "./scenario-kinds.ts";

const MODES = [
  { label: "Always the same reply", value: "one" },
  { label: "One of several, by weight", value: "one-of" },
  { label: "Several, one after another", value: "sequence" },
] as const satisfies readonly { label: string; value: ReplyMode }[];

const CONDITION_ORDER: ConditionName[] = [
  "prompt",
  "semantic",
  "toolResult",
  "turn",
  "system",
  "tools",
  "schema",
  "model",
  "header",
  "endpoint",
];

const PART_ORDER: PartName[] = [
  "text",
  "markdown",
  "lorem",
  "tool-call",
  "reasoning",
  "source",
  "json",
  "delay",
  "error",
  "fault",
  "finish",
];

const CONDITION_ITEMS = CONDITION_ORDER.map((name) => ({
  label: CONDITION_KINDS[name].label,
  name,
}));

const PART_ITEMS = PART_ORDER.map((name) => ({ label: PART_KINDS[name].label, name }));

interface AddMenuProps<NAME extends string> {
  label: string;
  items: { label: string; name: NAME }[];
  onAdd: (name: NAME) => void;
}

const AddMenu = <NAME extends string>({ items, label, onAdd }: AddMenuProps<NAME>) => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="outline" size="xs" className="w-fit" />}>
      <PlusIcon data-icon="inline-start" />
      {label}
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-56">
      {items.map((item) => (
        <DropdownMenuItem
          key={item.name}
          onClick={() => {
            onAdd(item.name);
          }}
        >
          {item.label}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

const RemoveButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <Button
    type="button"
    variant="ghost"
    size="icon-xs"
    className="-mr-[calc(var(--pad-icon)+var(--edge))]"
    aria-label={label}
    onClick={onClick}
  >
    <XIcon />
  </Button>
);

interface PartsProps {
  parts: PartDraft[];
  onChange: (parts: PartDraft[]) => void;
}

const Parts = ({ onChange, parts }: PartsProps) => (
  <div className="grid gap-3">
    {parts.map((part) => (
      <div key={part.id} className="border-border grid gap-2 border-l-2 pl-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs font-medium">
            {PART_KINDS[part.kind].label}
          </span>
          {parts.length > 1 ? (
            <RemoveButton
              label={`Remove ${PART_KINDS[part.kind].label}`}
              onClick={() => {
                onChange(parts.filter(({ id }) => id !== part.id));
              }}
            />
          ) : null}
        </div>
        <FieldInputs
          fields={PART_KINDS[part.kind].fields}
          values={part.values}
          onChange={(values) => {
            onChange(parts.map((item) => (item.id === part.id ? { ...item, values } : item)));
          }}
        />
      </div>
    ))}
    <AddMenu
      label="Add part"
      items={PART_ITEMS}
      onAdd={(kind) => {
        onChange([...parts, newPart(kind)]);
      }}
    />
  </div>
);

interface ResultProps {
  result: ResultDraft;
  title: string;
  isWeighted: boolean;
  onChange: (result: ResultDraft) => void;
  onRemove: (() => void) | undefined;
}

const Result = ({ isWeighted, onChange, onRemove, result, title }: ResultProps) => {
  const id = useId();

  return (
    <div className="border-border grid gap-3 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        {onRemove ? <RemoveButton label={`Remove ${title}`} onClick={onRemove} /> : null}
      </div>
      {isWeighted ? (
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-name`} size="sm">
              Name <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Input
              id={`${id}-name`}
              value={result.name}
              onChange={(event) => {
                onChange({ ...result, name: event.target.value });
              }}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-weight`} size="sm">
              Weight
            </Label>
            <Input
              id={`${id}-weight`}
              inputMode="decimal"
              placeholder="1"
              value={result.weight}
              onChange={(event) => {
                onChange({ ...result, weight: event.target.value });
              }}
            />
          </div>
        </div>
      ) : null}
      <Parts
        parts={result.parts}
        onChange={(parts) => {
          onChange({ ...result, parts });
        }}
      />
    </div>
  );
};

interface ScenarioFormProps {
  form: ScenarioForm;
  onChange: (form: ScenarioForm) => void;
}

const Conditions = ({ form, onChange }: ScenarioFormProps) => {
  const used = new Set<string>(form.conditions.map(({ kind }) => kind));

  return (
    <div className="grid content-start gap-3">
      <h4 className="text-sm font-medium md:leading-9">When</h4>
      {form.conditions.length === 0 ? (
        <p className="text-muted-foreground text-sm">Any request.</p>
      ) : null}
      {form.conditions.map((condition) => (
        <div key={condition.kind} className="border-border grid gap-2 border-l-2 pl-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground text-xs font-medium">
              {CONDITION_KINDS[condition.kind].label}
            </span>
            <RemoveButton
              label={`Remove ${CONDITION_KINDS[condition.kind].label}`}
              onClick={() => {
                onChange({
                  ...form,
                  conditions: form.conditions.filter(({ kind }) => kind !== condition.kind),
                });
              }}
            />
          </div>
          <FieldInputs
            fields={CONDITION_KINDS[condition.kind].fields}
            values={condition.values}
            onChange={(values) => {
              onChange({
                ...form,
                conditions: form.conditions.map((item) =>
                  item.kind === condition.kind ? { ...item, values } : item,
                ),
              });
            }}
          />
        </div>
      ))}
      <AddMenu
        label="Add condition"
        items={CONDITION_ITEMS.filter(({ name }) => !used.has(name))}
        onAdd={(kind) => {
          onChange({
            ...form,
            conditions: [
              ...form.conditions,
              { kind, values: { ...CONDITION_KINDS[kind].initial } },
            ],
          });
        }}
      />
    </div>
  );
};

const withMode = (form: ScenarioForm, mode: ReplyMode) => ({
  ...form,
  mode,
  results:
    mode !== "one" && form.results.length < 2 ? [...form.results, newResult()] : form.results,
});

const Replies = ({ form, onChange }: ScenarioFormProps) => {
  const shown = form.mode === "one" ? form.results.slice(0, 1) : form.results;

  const changeResult = (result: ResultDraft) => {
    onChange({
      ...form,
      results: form.results.map((item) => (item.id === result.id ? result : item)),
    });
  };

  return (
    <div className="grid content-start gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">Reply</h4>
        <Choice
          label="How it replies"
          items={MODES}
          value={form.mode}
          onChange={(mode) => {
            onChange(withMode(form, mode));
          }}
          className="w-56"
        />
      </div>
      {form.mode === "one"
        ? shown.map((result) => (
            <Parts
              key={result.id}
              parts={result.parts}
              onChange={(parts) => {
                changeResult({ ...result, parts });
              }}
            />
          ))
        : shown.map((result, index) => (
            <Result
              key={result.id}
              result={result}
              title={`Reply ${index + 1}`}
              isWeighted={form.mode === "one-of"}
              onChange={changeResult}
              onRemove={
                shown.length > 1
                  ? () => {
                      onChange({
                        ...form,
                        results: form.results.filter(({ id }) => id !== result.id),
                      });
                    }
                  : undefined
              }
            />
          ))}
      {form.mode === "one" ? null : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              onChange({ ...form, results: [...form.results, newResult()] });
            }}
          >
            <PlusIcon data-icon="inline-start" />
            Add reply
          </Button>
          {form.mode === "sequence" ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-foreground size-4 shrink-0"
                checked={form.loop}
                onChange={(event) => {
                  onChange({ ...form, loop: event.target.checked });
                }}
              />
              Start over after the last one
            </label>
          ) : null}
        </div>
      )}
    </div>
  );
};

/** A scenario's conditions and reply as inputs. */
export const ScenarioFormFields = ({ form, onChange }: ScenarioFormProps) => {
  const nameId = useId();
  const extra = Object.keys(form.extra);

  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5 sm:max-w-xs">
        <Label htmlFor={nameId} size="sm">
          Name <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input
          id={nameId}
          value={form.name}
          onChange={(event) => {
            onChange({ ...form, name: event.target.value });
          }}
        />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Conditions form={form} onChange={onChange} />
        <Replies form={form} onChange={onChange} />
      </div>
      {extra.length > 0 ? (
        <p className="text-muted-foreground text-xs">
          This scenario also sets {extra.join(" and ")}. Edit it as JSON to change that.
        </p>
      ) : null}
    </div>
  );
};
