"use client";

import { useState } from "react";
import { CodeBlock, CodeBlockCopyButton } from "@repo/ui/components/ai-elements/code-block";

import { siteConfig } from "#/lib/site-config.ts";
import { Choice } from "../../../_components/choice.tsx";

const KEY = "process.env.LOREMLLM_KEY";

const CLIENTS = [
  { label: "OpenAI SDK", value: "openai" },
  { label: "Anthropic SDK", value: "anthropic" },
  { label: "AI SDK UI", value: "ai-sdk-ui" },
  { label: "eve", value: "eve" },
  { label: "MCP", value: "mcp" },
  { label: "curl", value: "curl" },
] as const;

type Client = (typeof CLIENTS)[number]["value"];

const LANGUAGES = new Map<Client, "bash" | "json">([
  ["curl", "bash"],
  ["mcp", "json"],
]);

const snippets = (address: string, isPublic: boolean) => {
  const key = isPublic ? '"any"' : KEY;

  return {
    "ai-sdk-ui": `const { messages, sendMessage } = useChat({
  transport: new DefaultChatTransport({
    api: "${address}/api/chat",${
      isPublic
        ? ""
        : `
    // A private mock's key would reach the browser. Call it from your server, or make it public.`
    }
  }),
});`,
    anthropic: `const anthropic = new Anthropic({
  baseURL: "${address}",
  apiKey: ${key},
});`,
    curl: `curl ${address}/v1/chat/completions \\
  -H "content-type: application/json" \\${
    isPublic
      ? ""
      : `
  -H "authorization: Bearer $LOREMLLM_KEY" \\`
  }
  -d '{"model":"gpt-5","messages":[{"role":"user","content":"Hello"}]}'`,
    eve: `const client = new Client({
  host: "${address}",${
    isPublic
      ? ""
      : `
  auth: { bearer: ${KEY} },`
  }
});`,
    mcp: `{
  "mcpServers": {
    "${address.slice(address.lastIndexOf("/") + 1)}": {
      "url": "${address}/mcp"${
        isPublic
          ? ""
          : `,
      "headers": { "Authorization": "Bearer lm_live_…" }`
      }
    }
  }
}`,
    openai: `const openai = new OpenAI({
  baseURL: "${address}/v1",
  apiKey: ${key},
});`,
  } satisfies Record<Client, string>;
};

interface ConnectCardProps {
  path: string;
  isPublic: boolean;
}

export const ConnectCard = ({ isPublic, path }: ConnectCardProps) => {
  const [client, setClient] = useState<Client>("openai");
  const address = `${siteConfig.url}${path}`;

  return (
    <details className="border-border group rounded-lg border">
      <summary className="focus-visible:ring-ring/50 flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-3 text-sm outline-none focus-visible:ring-3">
        <span className="min-w-0 truncate font-mono text-xs">{address}</span>
        <span className="text-muted-foreground group-open:hidden">Connect</span>
        <span className="text-muted-foreground hidden group-open:inline">Close</span>
      </summary>
      <div className="grid gap-3 px-4 pb-4">
        <Choice
          label="Client"
          items={CLIENTS}
          value={client}
          onChange={setClient}
          className="w-44"
        />
        <CodeBlock
          code={snippets(address, isPublic)[client]}
          language={LANGUAGES.get(client) ?? "typescript"}
        >
          <CodeBlockCopyButton />
        </CodeBlock>
      </div>
    </details>
  );
};
