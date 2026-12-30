"use client";

import { useId } from "react";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import { Choice } from "../../../_components/choice.tsx";
import type { Field, Values } from "./fields.ts";
import { isShown } from "./fields.ts";

const WIDE = new Set<Field["type"]>(["json", "long"]);

interface FieldInputProps {
  field: Field;
  value: string;
  /** Whether a heading above already says what the input is. */
  isTitled: boolean;
  onChange: (value: string) => void;
}

const FieldInput = ({ field, isTitled, onChange, value }: FieldInputProps) => {
  const id = useId();

  const shared = {
    "aria-label": isTitled ? field.label : undefined,
    id,
    onChange: (event: { target: { value: string } }) => {
      onChange(event.target.value);
    },
    placeholder: field.placeholder,
    value,
  };

  return (
    <div className={WIDE.has(field.type) ? "col-span-full grid gap-1.5" : "grid gap-1.5"}>
      {isTitled ? null : (
        <Label htmlFor={id} size="sm">
          {field.label}
          {field.optional === true ? (
            <span className="text-muted-foreground font-normal"> (optional)</span>
          ) : null}
        </Label>
      )}
      {field.options === undefined ? null : (
        <Choice
          id={id}
          label={shared["aria-label"]}
          items={field.options}
          value={value}
          onChange={onChange}
        />
      )}
      {field.options === undefined && WIDE.has(field.type) ? (
        <Textarea
          {...shared}
          rows={field.type === "json" ? 2 : 3}
          spellCheck={field.type === "long"}
          variant={field.type === "json" ? "code" : "default"}
          className="min-h-0"
        />
      ) : null}
      {field.options === undefined && !WIDE.has(field.type) ? (
        <Input {...shared} inputMode={field.type === "number" ? "decimal" : undefined} />
      ) : null}
    </div>
  );
};

interface FieldInputsProps {
  fields: readonly Field[];
  values: Values;
  onChange: (values: Values) => void;
}

/** The inputs of one condition or reply part. */
export const FieldInputs = ({ fields, onChange, values }: FieldInputsProps) => (
  <div className="grid flex-1 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
    {fields
      .filter((field) => isShown(field, values))
      .map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          isTitled={fields.length === 1}
          value={values[field.name] ?? ""}
          onChange={(value) => {
            onChange({ ...values, [field.name]: value });
          }}
        />
      ))}
  </div>
);
