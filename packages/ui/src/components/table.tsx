"use client";

import * as React from "react";
import {
  columnVisibilityFeature,
  flexRender,
  rowSelectionFeature,
  tableFeatures,
} from "@tanstack/react-table";
import type { RowData, Table as UseReactTable } from "@tanstack/react-table";

import { cn } from "cn";

const Table = ({ className, ...props }: React.ComponentProps<"table">) => (
  <div
    data-slot="table-container"
    className="scroll-cue-x relative w-full overflow-x-auto rounded-[inherit]"
  >
    <table
      data-slot="table"
      className={cn("w-full caption-bottom text-sm", className)}
      {...props}
    />
  </div>
);

const TableHeader = ({ className, ...props }: React.ComponentProps<"thead">) => (
  <thead data-slot="table-header" className={cn("[&_tr]:border-b", className)} {...props} />
);

const TableBody = ({ className, ...props }: React.ComponentProps<"tbody">) => (
  <tbody
    data-slot="table-body"
    className={cn("[&_tr:last-child]:border-0", className)}
    {...props}
  />
);

const TableFooter = ({ className, ...props }: React.ComponentProps<"tfoot">) => (
  <tfoot
    data-slot="table-footer"
    className={cn("border-t bg-muted/50 font-medium [&>tr]:last:border-b-0", className)}
    {...props}
  />
);

const TableRow = ({ className, ...props }: React.ComponentProps<"tr">) => (
  <tr
    data-slot="table-row"
    className={cn(
      "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
      className,
    )}
    {...props}
  />
);

const TableHead = ({
  align = "start",
  className,
  ...props
}: Omit<React.ComponentProps<"th">, "align"> & { align?: "start" | "end" }) => (
  <th
    data-slot="table-head"
    className={cn(
      "h-10 px-2 align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
      align === "end" ? "text-right" : "text-left",
      className,
    )}
    {...props}
  />
);

const TableCell = ({
  align = "start",
  className,
  verticalAlign = "middle",
  ...props
}: Omit<React.ComponentProps<"td">, "align"> & {
  align?: "start" | "end";
  verticalAlign?: "middle" | "top";
}) => (
  <td
    data-slot="table-cell"
    className={cn(
      "p-2 whitespace-nowrap [&:has([role=checkbox])]:pr-0",
      align === "end" && "text-right",
      verticalAlign === "top" ? "align-top" : "align-middle",
      className,
    )}
    {...props}
  />
);

const TableCaption = ({ className, ...props }: React.ComponentProps<"caption">) => (
  <caption
    data-slot="table-caption"
    className={cn("mt-4 text-sm text-muted-foreground", className)}
    {...props}
  />
);

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };

/**
 * The feature set every AutoTable is built on. Features are opt-in, and
 * AutoTable's markup reads `row.getVisibleCells()` and `row.getIsSelected()`,
 * which column visibility and row selection provide. Build tables with
 * `useTable({ features: autoTableFeatures, ... })` so the instance carries the
 * APIs AutoTable renders with.
 */
export const autoTableFeatures = tableFeatures({
  columnVisibilityFeature,
  rowSelectionFeature,
});

export type AutoTableFeatures = typeof autoTableFeatures;

type AutoTableProps<TData extends RowData> = {
  table: UseReactTable<AutoTableFeatures, TData>;
} & React.HTMLAttributes<HTMLTableElement>;

export const AutoTable = <TData extends RowData>({ table, ...props }: AutoTableProps<TData>) => {
  const columns = table.getAllColumns();

  return (
    <Table {...props}>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {headerGroup.headers.map((header) => (
              <TableHead key={header.id}>
                {header.isPlaceholder
                  ? null
                  : flexRender(header.column.columnDef.header, header.getContext())}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.length ? (
          table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              data-row-id={row.id}
              data-state={row.getIsSelected() && "selected"}
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))
        ) : (
          <TableRow>
            <TableCell colSpan={columns.length} className="h-24 text-center">
              No data available
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
};
