"use client";

import { CheckIcon, XIcon } from "lucide-react";

import type { JsonObject } from "./fields.ts";
import type { RequestLog } from "./request-log.ts";
import { describePart } from "./request-log.ts";

const Part = ({ part }: { part: JsonObject }) => {
  const { label, text } = describePart(part);

  return (
    <div className="grid gap-0.5">
      {label === "" ? null : (
        <span className="text-muted-foreground font-mono text-xs">{label}</span>
      )}
      <pre className="font-sans text-sm break-words whitespace-pre-wrap">{text}</pre>
    </div>
  );
};

/** The parts of a list, each under a key that is its place: a log never changes. */
export const Parts = ({ parts }: { parts: JsonObject[] }) => (
  <div className="grid gap-2">
    {[...parts.entries()].map(([place, part]) => (
      <Part key={place} part={part} />
    ))}
  </div>
);

/** How every scenario compared with a request, in the order they were tried. */
export const Trace = ({
  trace,
  answeredBy,
}: {
  trace: RequestLog["trace"];
  answeredBy: string | null;
}) => (
  <ul className="grid gap-1.5">
    {trace.map(({ conditions, passed, scenario, similarity }) => (
      <li
        key={scenario}
        data-answered={scenario === answeredBy}
        className="text-muted-foreground data-[answered=true]:text-foreground flex items-start gap-2 text-sm"
      >
        {passed ? (
          <CheckIcon aria-label="Matched" className="mt-0.5 size-4 shrink-0" />
        ) : (
          <XIcon aria-label="Didn’t match" className="mt-0.5 size-4 shrink-0 opacity-60" />
        )}
        <span className="min-w-0">
          <span className={scenario === answeredBy ? "font-medium" : undefined}>{scenario}</span>
          {scenario === answeredBy ? " answered" : null}
          {conditions
            .filter((condition) => !condition.passed)
            .map(({ condition }) => (
              <span key={condition} className="block text-xs break-words">
                {condition}
              </span>
            ))}
          {similarity === null ? null : (
            <span className="block text-xs tabular-nums">Similarity {similarity.toFixed(2)}</span>
          )}
        </span>
      </li>
    ))}
  </ul>
);
