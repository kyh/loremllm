"use client";

import { useState } from "react";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { useQuery } from "@tanstack/react-query";

import type { RouterOutputs } from "@repo/contract";
import { orpc } from "#/orpc/browser.ts";
import { Choice } from "../../../_components/choice.tsx";
import { LoadFailed, Loading } from "../../../_components/load-state.tsx";
import type { RequestLog } from "./request-log.ts";
import { readLog, scenarioFromRequest } from "./request-log.ts";
import { Parts, Trace } from "./request-view.tsx";
import type { ScenarioDraft } from "./scenario-draft.ts";

const POLL_MS = 3000;

const SHOWN = [
  { label: "All requests", value: "all" },
  { label: "Unmatched", value: "unmatched" },
] as const;

type Shown = (typeof SHOWN)[number]["value"];

type Requests = RouterOutputs["mock"]["requests"]["requests"];

const time = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  month: "short",
  second: "2-digit",
});

const Json = ({ value }: { value: NonNullable<RequestLog["mcp"]>["result"] }) => (
  <pre className="font-mono text-xs break-words whitespace-pre-wrap">
    {JSON.stringify(value, null, 2)}
  </pre>
);

const McpExchange = ({ mcp }: { mcp: NonNullable<RequestLog["mcp"]> }) => (
  <>
    <section className="grid gap-3">
      <h3 className="text-sm font-medium">
        {mcp.name} <span className="text-muted-foreground font-normal">{mcp.method}</span>
      </h3>
      <Json value={mcp.arguments ?? {}} />
    </section>
    <section className="grid gap-3">
      <h3 className="text-sm font-medium">{mcp.error === undefined ? "Result" : "Error"}</h3>
      <Json value={mcp.error ?? mcp.result ?? null} />
    </section>
  </>
);

interface RequestDetailProps {
  slug: string;
  id: string;
  onCreateScenario: ((scenario: ScenarioDraft) => void) | undefined;
}

const RequestDetail = ({ id, onCreateScenario, slug }: RequestDetailProps) => {
  const request = useQuery(orpc.mock.request.queryOptions({ input: { id, mock: slug } }));

  if (request.isPending) {
    return <Loading />;
  }

  if (request.isError) {
    return (
      <LoadFailed
        title="Failed to load the request"
        message={request.error.message}
        onRetry={() => {
          void request.refetch();
        }}
      />
    );
  }

  const log = readLog(request.data.log);

  return (
    <div className="grid content-start gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          {[request.data.endpoint, log.request.model, `v${request.data.version}`]
            .filter((part) => part !== "")
            .join(" · ")}
        </p>
        {onCreateScenario && log.mcp === undefined ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onCreateScenario(scenarioFromRequest(log));
            }}
          >
            Create scenario
          </Button>
        ) : null}
      </div>
      {log.trimmed ? (
        <p className="text-muted-foreground text-xs">This request was long, so it was shortened.</p>
      ) : null}
      {log.error === undefined ? null : <p className="text-destructive text-sm">{log.error}</p>}
      {log.mcp === undefined ? (
        <section className="grid gap-3">
          <h3 className="text-sm font-medium">Messages</h3>
          {[...log.request.messages.entries()].map(([place, { content, role }]) => (
            <div key={place} className="border-border grid gap-1 border-l-2 pl-3">
              <span className="text-muted-foreground text-xs font-medium">{role}</span>
              <Parts parts={content} />
            </div>
          ))}
        </section>
      ) : (
        <McpExchange mcp={log.mcp} />
      )}
      {log.trace.length > 0 ? (
        <section className="grid gap-3">
          <h3 className="text-sm font-medium">Scenarios, in order</h3>
          <Trace trace={log.trace} answeredBy={log.scenario} />
        </section>
      ) : null}
      {log.parts.length > 0 ? (
        <section className="grid gap-3">
          <h3 className="text-sm font-medium">
            Reply{log.result === null ? "" : `: ${log.result}, picked by weight`}
          </h3>
          <Parts parts={log.parts} />
        </section>
      ) : null}
      {log.chunks.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {log.chunks.length} {log.chunks.length === 1 ? "chunk" : "chunks"} sent
          </summary>
          <ol className="grid gap-1 pt-3">
            {[...log.chunks.entries()].map(([place, { atMs, data }]) => (
              <li key={place} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 text-xs">
                <span className="text-muted-foreground tabular-nums">{Math.round(atMs)} ms</span>
                <code className="break-all">{data.trim()}</code>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
};

interface RequestRowsProps {
  requests: Requests;
  selected: string | null;
  onSelect: (id: string) => void;
}

const RequestRows = ({ onSelect, requests, selected }: RequestRowsProps) => (
  <ul className="border-border divide-border divide-y overflow-hidden rounded-lg border">
    {requests.map((request) => (
      <li key={request.id}>
        <Button
          type="button"
          variant="row"
          aria-pressed={request.id === selected}
          className="flex w-full flex-col items-stretch gap-1"
          onClick={() => {
            onSelect(request.id);
          }}
        >
          <span className="truncate text-sm">{request.prompt || "No prompt"}</span>
          <span className="text-muted-foreground flex items-center gap-2 text-xs">
            <Badge
              variant={request.status >= 400 || request.status < 0 ? "destructive" : "outline"}
            >
              {request.status}
            </Badge>
            <span className="min-w-0 truncate">{request.scenario ?? "No scenario matched"}</span>
            <time dateTime={request.at.toISOString()} className="ml-auto shrink-0 tabular-nums">
              {time.format(request.at)}
            </time>
          </span>
        </Button>
      </li>
    ))}
  </ul>
);

interface RequestInspectorProps {
  slug: string;
  onCreateScenario: ((scenario: ScenarioDraft) => void) | undefined;
}

export const RequestInspector = ({ onCreateScenario, slug }: RequestInspectorProps) => {
  const [shown, setShown] = useState<Shown>("all");
  const [prompt, setPrompt] = useState("");
  const [before, setBefore] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const page = useQuery(
    orpc.mock.requests.queryOptions({
      input: {
        before: before ?? undefined,
        mock: slug,
        prompt: prompt.trim() || undefined,
        unmatched: shown === "unmatched" ? true : undefined,
      },
      placeholderData: (previous) => previous,
      refetchInterval: before === null ? POLL_MS : false,
    }),
  );

  const isFiltered = shown !== "all" || prompt.trim() !== "";

  if (page.isPending) {
    return <Loading />;
  }

  if (page.isError) {
    return (
      <LoadFailed
        title="Failed to load requests"
        message={page.error.message}
        onRetry={() => {
          void page.refetch();
        }}
      />
    );
  }

  const { next, requests } = page.data;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Choice
          label="Which requests"
          items={SHOWN}
          value={shown}
          className="w-40"
          onChange={(value) => {
            setShown(value);
            setBefore(null);
          }}
        />
        <Input
          aria-label="Find in prompts"
          placeholder="Find in prompts"
          className="w-full sm:w-64"
          value={prompt}
          onChange={(event) => {
            setPrompt(event.target.value);
            setBefore(null);
          }}
        />
      </div>
      {requests.length === 0 ? (
        <p className="text-muted-foreground border-border rounded-lg border px-4 py-12 text-center text-sm">
          {isFiltered
            ? "No request fits."
            : "No requests yet. They show up here as your code sends them."}
        </p>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <div className={selected === null ? "grid gap-3" : "hidden gap-3 lg:grid"}>
            <RequestRows requests={requests} selected={selected} onSelect={setSelected} />
            <div className="flex justify-between gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={before === null}
                onClick={() => {
                  setBefore(null);
                }}
              >
                Newest
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={next === null}
                onClick={() => {
                  setBefore(next);
                }}
              >
                Older
              </Button>
            </div>
          </div>
          {selected === null ? (
            <p className="text-muted-foreground hidden py-12 text-center text-sm lg:block">
              Pick a request to see what was sent and why it got its reply.
            </p>
          ) : (
            <div className="grid min-w-0 gap-4">
              <Button
                variant="outline"
                size="sm"
                className="w-fit lg:hidden"
                onClick={() => {
                  setSelected(null);
                }}
              >
                Back to requests
              </Button>
              <RequestDetail
                key={selected}
                slug={slug}
                id={selected}
                onCreateScenario={onCreateScenario}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
