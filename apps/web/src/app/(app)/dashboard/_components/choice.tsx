"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

interface ChoiceProps<VALUE extends string> {
  id?: string;
  label?: string;
  items: readonly { label: string; value: VALUE }[];
  value: VALUE;
  onChange: (value: VALUE) => void;
  disabled?: boolean;
  className?: string;
}

/** A select of a few fixed values. */
export const Choice = <VALUE extends string>({
  className,
  disabled,
  id,
  items,
  label,
  onChange,
  value,
}: ChoiceProps<VALUE>) => (
  <Select
    disabled={disabled}
    items={items}
    value={value}
    onValueChange={(next) => {
      if (next !== null) {
        onChange(next);
      }
    }}
  >
    <SelectTrigger id={id} aria-label={label} className={className ?? "w-full"}>
      <SelectValue />
    </SelectTrigger>
    <SelectContent>
      {items.map((item) => (
        <SelectItem key={item.value} value={item.value}>
          {item.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);
