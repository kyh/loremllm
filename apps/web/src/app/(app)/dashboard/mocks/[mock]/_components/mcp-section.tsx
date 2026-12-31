"use client";

import type { Dispatch } from "react";
import { useState } from "react";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import type { EditorEvent } from "./editor-state.ts";
import { readMcpServer } from "./mcp-server.ts";

const EXAMPLE = `{
  "tools": {
    "lookupOrder": {
      "scenarios": [{ "reply": { "type": "json", "value": { "status": "delivered" } } }]
    }
  }
}`;

const Names = ({ label, names }: { label: string; names: string[] }) =>
  names.length === 0 ? null : (
    <p className="text-sm">
      <span className="text-muted-foreground">{label}: </span>
      {names.join(", ")}
    </p>
  );

const Offered = ({ mcp }: { mcp: string }) => {
  const server = readMcpServer(mcp);

  if (server === null) {
    return <p className="text-destructive text-sm">This isn’t an MCP server yet.</p>;
  }

  return (
    <div className="grid gap-2">
      <ul className="grid gap-3">
        {server.tools.map(({ description, name, scenarios }) => (
          <li key={name} className="grid gap-0.5 text-sm">
            <span className="font-medium">{name}</span>
            {description === undefined ? null : (
              <span className="text-muted-foreground text-xs">{description}</span>
            )}
            <span className="text-muted-foreground text-xs">
              {scenarios.length === 0 ? "No scenarios" : `Scenarios: ${scenarios.join(", ")}`}
            </span>
          </li>
        ))}
      </ul>
      <Names label="Resources" names={server.resources} />
      <Names label="Prompts" names={server.prompts} />
    </div>
  );
};

interface McpSectionProps {
  mcp: string;
  isReadOnly: boolean;
  dispatch: Dispatch<EditorEvent>;
}

/** The mock's `mcp` block: what it offers, and its JSON. */
export const McpSection = ({ dispatch, isReadOnly, mcp }: McpSectionProps) => {
  const [isOpen, setIsOpen] = useState(mcp !== "");

  return (
    <details
      className="border-border rounded-lg border"
      open={isOpen}
      onToggle={(event) => {
        setIsOpen(event.currentTarget.open);
      }}
    >
      <summary className="focus-visible:ring-ring/50 cursor-pointer rounded-lg px-4 py-3 text-sm outline-none focus-visible:ring-3">
        MCP server
      </summary>
      <div className="grid gap-4 px-4 pb-4">
        <p className="text-muted-foreground text-xs">
          Tools, resources and prompts this mock serves at /mcp. Leave it empty if it isn’t an MCP
          server. The test panel sends prompts only, so try a tool from an MCP client.
        </p>
        {mcp.trim() === "" ? null : <Offered mcp={mcp} />}
        <div className="grid gap-1.5">
          <Label htmlFor="mock-mcp" size="sm">
            MCP definition, as JSON
          </Label>
          <Textarea
            id="mock-mcp"
            variant="code"
            className="max-h-96 min-h-32"
            spellCheck={false}
            readOnly={isReadOnly}
            placeholder={EXAMPLE}
            value={mcp}
            onChange={(event) => {
              dispatch({ mcp: event.target.value, type: "mcp" });
            }}
          />
        </div>
      </div>
    </details>
  );
};
