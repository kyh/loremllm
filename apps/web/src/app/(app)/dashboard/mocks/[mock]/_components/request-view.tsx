"use client";

import { CheckIcon, MinusIcon, XIcon } from "lucide-react";

import type { JsonObject } from "./fields.ts";
import type { RequestLog } from "./request-log.ts";
import { describePart } from "./request-log.ts";
import { CONDITION_KINDS, isConditionName } from "./scenario-kinds.ts";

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

const labelOf = (condition: string) =>
  isConditionName(condition) ? CONDITION_KINDS[condition].label : condition;

type Compared = RequestLog["trace"][number];

const Outcome = ({
  conditions,
  isAnswer,
  passed,
  scenario,
  similarity,
}: Compared & { isAnswer: boolean }) => {
  const NotAnswer = passed ? MinusIcon : XIcon;
  const Icon = isAnswer ? CheckIcon : NotAnswer;
  const failed = conditions.filter((condition) => !condition.passed);

  return (
    <li
      data-answer={isAnswer}
      className="text-muted-foreground data-[answer=true]:text-foreground flex items-start gap-2 text-sm"
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">
        <span className={isAnswer ? "font-medium" : undefined}>{scenario}</span>
        {isAnswer ? " answered" : null}
        {passed && !isAnswer ? (
          <span className="block text-xs">Matches too, but comes later</span>
        ) : null}
        {failed.map(({ condition }) => (
          <span key={condition} className="block text-xs break-words">
            {labelOf(condition)} doesn’t match
          </span>
        ))}
        {similarity === null ? null : (
          <span className="block text-xs tabular-nums">Similarity {similarity.toFixed(2)}</span>
        )}
      </span>
    </li>
  );
};

/** How every scenario compared with a request, in the order they were tried. */
export const Trace = ({
  answeredBy,
  trace,
}: {
  trace: RequestLog["trace"];
  answeredBy: string | null;
}) => (
  <ul className="grid gap-1.5">
    {trace.map((compared) => (
      <Outcome key={compared.scenario} {...compared} isAnswer={compared.scenario === answeredBy} />
    ))}
  </ul>
);
