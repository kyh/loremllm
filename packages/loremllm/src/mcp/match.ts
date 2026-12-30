import { z } from "zod";

import { isString } from "../guards.ts";
import { isJsonObject } from "../json.ts";
import type { ScenarioTrace } from "../match.ts";
import { scenarioLabel, toRegExp } from "../match.ts";
import { MockProblemError } from "../problem.ts";
import type { JsonObject, JsonValue, RegexSource } from "../types.ts";
import type { McpInputMatch, McpScenario, McpTool, McpWhen } from "./types.ts";

const regexSource = z.strictObject({ flags: z.string().optional(), regex: z.string() });

const isRegex = (match: McpInputMatch): match is RegExp | RegexSource =>
  match instanceof RegExp || regexSource.safeParse(match).success;

const isInputObject = (match: McpInputMatch): match is { [key: string]: McpInputMatch } =>
  typeof match === "object" && match !== null && !Array.isArray(match) && !isRegex(match);

const matchesInput: (actual: JsonValue | undefined, expected: McpInputMatch) => boolean = (
  actual,
  expected,
) => {
  if (isRegex(expected)) {
    return isString(actual) && toRegExp(expected).test(actual);
  }

  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matchesInput(actual[index], item))
    );
  }

  if (isInputObject(expected)) {
    return (
      isJsonObject(actual) &&
      Object.entries(expected).every(([key, value]) => matchesInput(actual[key], value))
    );
  }

  return actual === expected;
};

export interface McpCallRequest {
  input: JsonObject;
  headers: Record<string, string>;
}

interface Evaluation {
  conditions: ScenarioTrace["conditions"];
  passed: boolean;
}

const evaluate = (when: McpWhen, call: McpCallRequest) => {
  const conditions: ScenarioTrace["conditions"] = [];

  if (when.input !== undefined) {
    conditions.push({ condition: "input", passed: matchesInput(call.input, when.input) });
  }

  for (const [name, value] of Object.entries(when.header ?? {})) {
    conditions.push({
      condition: `header ${name}`,
      passed: call.headers[name.toLowerCase()] === value,
    });
  }

  if (when.anyOf !== undefined) {
    conditions.push({
      condition: "anyOf",
      passed: when.anyOf.some((option) => evaluate(option, call).passed),
    });
  }

  if (when.not !== undefined) {
    conditions.push({ condition: "not", passed: !evaluate(when.not, call).passed });
  }

  const evaluation: Evaluation = {
    conditions,
    passed: conditions.every((condition) => condition.passed),
  };

  return evaluation;
};

interface ToolMatch {
  label: string;
  scenario: McpScenario;
}

const labelOf = (tool: string, scenario: McpScenario, index: number) =>
  `${tool}/${scenarioLabel(scenario, index)}`;

const forcedScenario = (tools: Record<string, McpTool>, name: string, forced: string) => {
  const found = Object.entries(tools).flatMap(([tool, { scenarios }]) =>
    scenarios.flatMap((scenario, index) => {
      const label = labelOf(tool, scenario, index);

      return forced === label || forced === scenario.name ? [{ label, scenario, tool }] : [];
    }),
  );

  if (found.length === 0) {
    throw new MockProblemError("invalid-request", `No tool has a scenario named "${forced}".`);
  }

  return found.find(({ tool }) => tool === name);
};

/** The first of a tool's scenarios that matches a call. Labels start with the tool's name. */
export const matchTool = (tools: Record<string, McpTool>, name: string, call: McpCallRequest) => {
  const header = call.headers["loremllm-scenario"];
  const forced = header === undefined ? undefined : forcedScenario(tools, name, header);
  const trace: ScenarioTrace[] = [];
  let best: ToolMatch | undefined;

  if (forced !== undefined) {
    trace.push({ conditions: [], passed: true, scenario: forced.label, similarity: undefined });

    return { best: forced, trace };
  }

  for (const [index, scenario] of (tools[name]?.scenarios ?? []).entries()) {
    const label = labelOf(name, scenario, index);
    const { conditions, passed } = evaluate(scenario.when ?? {}, call);
    trace.push({ conditions, passed, scenario: label, similarity: undefined });

    if (passed) {
      best ??= { label, scenario };
    }
  }

  return { best, trace };
};
