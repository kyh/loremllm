import { isString } from "./guards.ts";
import { matchesPartially } from "./json.ts";
import type {
  Guard,
  JsonValue,
  Mock,
  MockRequest,
  MockToolResultContent,
  Scenario,
  SemanticMatch,
  TextMatch,
  ToolResultMatch,
  When,
} from "./types.ts";

/** Turns texts into vectors whose cosine similarity says how close they are in meaning. */
export type Embed = (texts: string[]) => Promise<number[][]>;

/** One condition of a scenario, and whether the request met it. */
interface ConditionTrace {
  condition: string;
  passed: boolean;
}

/** How one scenario compared with a request. */
export interface ScenarioTrace {
  scenario: string;
  passed: boolean;
  conditions: ConditionTrace[];
  /** Cosine similarity, for a scenario with a `semantic` condition. */
  similarity: number | undefined;
}

const DEFAULT_THRESHOLD = 0.5;

/** A RegExp of either form, without the flags that make it remember its last match. */
export const toRegExp = (match: Exclude<TextMatch, string>) => {
  const source = match instanceof RegExp ? match.source : match.regex;
  const flags = match.flags ?? "";

  return new RegExp(source, flags.replaceAll(/[gy]/gu, ""));
};

const matchText = (value: string, match: TextMatch) => {
  if (isString(match)) {
    return { groups: undefined, passed: value.toLowerCase().includes(match.toLowerCase()) };
  }

  const found = toRegExp(match).exec(value) ?? undefined;

  return { groups: found, passed: found !== undefined };
};

const toolResultValue = (result: MockToolResultContent) => result.output.value;

const isFailedResult = (result: MockToolResultContent) =>
  result.output.type === "error-json" || result.output.type === "error-text";

const matchToolResult = (results: MockToolResultContent[], match: string | ToolResultMatch) => {
  const expected: ToolResultMatch = isString(match) ? { name: match } : match;

  return results.some(
    (result) =>
      result.toolName === expected.name &&
      (expected.isError === undefined || expected.isError === isFailedResult(result)) &&
      (expected.output === undefined || matchesPartially(toolResultValue(result), expected.output)),
  );
};

const semanticOf = (match: string | SemanticMatch) => {
  const semantic: SemanticMatch = isString(match) ? { text: match } : match;

  return semantic;
};

const cosine = (left: number[], right: number[]) => {
  let dot = 0;
  let leftSize = 0;
  let rightSize = 0;

  for (const [index, value] of left.entries()) {
    const other = right[index] ?? 0;
    dot += value * other;
    leftSize += value * value;
    rightSize += other * other;
  }

  const size = Math.sqrt(leftSize * rightSize);

  return size === 0 ? 0 : dot / size;
};

interface Evaluation {
  passed: boolean;
  conditions: ConditionTrace[];
  similarity: number | undefined;
  match: RegExpExecArray | undefined;
}

interface Similarity {
  promptTo: (text: string) => number;
  defaultThreshold: number;
}

const checkRequest = (when: When, request: MockRequest) => {
  const { endpoint, header, schema, toolResult, tools, turn } = when;

  const checks: [string, boolean | undefined][] = [
    ["turn", turn === undefined ? undefined : request.turn === turn],
    ...Object.entries(header ?? {}).map<[string, boolean]>(([name, value]) => [
      `header ${name}`,
      request.headers[name.toLowerCase()] === value,
    ]),
    ["tools", tools?.every((tool) => request.tools.includes(tool))],
    [
      "toolResult",
      toolResult === undefined ? undefined : matchToolResult(request.toolResults, toolResult),
    ],
    [
      "schema",
      schema === undefined
        ? undefined
        : request.schema !== undefined && (schema === true || request.schema.name === schema),
    ],
    ["endpoint", endpoint === undefined ? undefined : [endpoint].flat().includes(request.endpoint)],
  ];

  return checks.flatMap<[string, boolean]>(([condition, passed]) =>
    passed === undefined ? [] : [[condition, passed]],
  );
};

// WARNING: `prompt` must not match a request that ends with a tool result, or the scenario that called the tool answers its result too, and calls it again.
const evaluate = (
  when: When,
  request: MockRequest,
  similarity: Similarity,
  allowAnsweredPrompt = false,
) => {
  const conditions: ConditionTrace[] = [];
  let closest: number | undefined;
  let match: RegExpExecArray | undefined;

  const check = (condition: string, passed: boolean) => {
    conditions.push({ condition, passed });
  };

  const answered = allowAnsweredPrompt || when.toolResult !== undefined;
  const hasPrompt = answered || request.toolResults.length === 0;

  const checkText = (condition: string, value: string, expected: TextMatch, applies = true) => {
    const result = matchText(value, expected);
    check(condition, applies && result.passed);

    if (applies) {
      match ??= result.groups;
    }
  };

  if (when.prompt !== undefined) {
    checkText("prompt", request.lastUserMessage, when.prompt, hasPrompt);
  }

  if (when.system !== undefined) {
    checkText("system", request.system, when.system);
  }

  if (when.model !== undefined) {
    checkText("model", request.model, when.model);
  }

  for (const [condition, passed] of checkRequest(when, request)) {
    check(condition, passed);
  }

  if (when.anyOf !== undefined) {
    const options = when.anyOf.map((option) => evaluate(option, request, similarity, answered));
    const passing = options.filter((option) => option.passed);
    check("anyOf", passing.length > 0);
    match ??= passing.find((option) => option.match !== undefined)?.match;

    for (const option of passing) {
      if (option.similarity !== undefined) {
        closest = Math.max(closest ?? 0, option.similarity);
      }
    }
  }

  if (when.not !== undefined) {
    check("not", !evaluate(when.not, request, similarity, answered).passed);
  }

  if (when.semantic !== undefined) {
    const { text, threshold = similarity.defaultThreshold } = semanticOf(when.semantic);
    closest = similarity.promptTo(text);
    check("semantic", hasPrompt && closest >= threshold);
  }

  const evaluation: Evaluation = {
    conditions,
    match,
    passed: conditions.every((condition) => condition.passed),
    similarity: closest,
  };

  return evaluation;
};

const semanticTexts: (when: When | undefined) => string[] = (when) =>
  when === undefined
    ? []
    : [
        ...(when.semantic === undefined ? [] : [semanticOf(when.semantic).text]),
        ...(when.anyOf ?? []).flatMap(semanticTexts),
        ...semanticTexts(when.not),
      ];

/** Remembers the vectors of the texts scenarios compare against, which don't change. */
export const createSimilarity = (embed: Embed, defaultThreshold = DEFAULT_THRESHOLD) => {
  const known = new Map<string, number[]>();

  return async (prompt: string, texts: string[]) => {
    if (texts.length === 0) {
      const none: Similarity = { defaultThreshold, promptTo: () => 0 };

      return none;
    }

    const missing = [...new Set(texts)].filter((text) => !known.has(text));
    const [promptVector = [], ...vectors] = await embed([prompt, ...missing]);

    for (const [index, text] of missing.entries()) {
      known.set(text, vectors[index] ?? []);
    }

    const similarity: Similarity = {
      defaultThreshold,
      promptTo: (text) => cosine(promptVector, known.get(text) ?? []),
    };

    return similarity;
  };
};

/** What a scenario goes by: its name, or its place in the list. */
export const scenarioLabel = (scenario: Pick<Scenario, "name">, index: number) =>
  scenario.name ?? String(index);

interface ScenarioMatch {
  scenario: Scenario;
  label: string;
  match: RegExpExecArray | undefined;
  similarity: number | undefined;
}

/**
 * The scenario that answers `request`: the first that matches. When that one matched by meaning,
 * the closest of every scenario that did, so listing order only settles a tie.
 */
export const matchScenario = async (
  mock: Mock,
  request: MockRequest,
  compare: ReturnType<typeof createSimilarity>,
  guard: Guard,
  onMatch?: (scenario: Scenario) => void,
) => {
  const texts = mock.scenarios.flatMap((scenario) => semanticTexts(scenario.when));
  const similarity = await compare(request.lastUserMessage, texts);

  const evaluations = guard(() =>
    mock.scenarios.map((scenario) => ({
      evaluation: evaluate(scenario.when ?? {}, request, similarity),
      scenario,
    })),
  );

  const trace: ScenarioTrace[] = [];
  let best: ScenarioMatch | undefined;

  for (const [index, { evaluation, scenario }] of evaluations.entries()) {
    const label = scenarioLabel(scenario, index);

    trace.push({
      conditions: evaluation.conditions,
      passed: evaluation.passed,
      scenario: label,
      similarity: evaluation.similarity,
    });

    const beats =
      best === undefined ||
      (best.similarity !== undefined && (evaluation.similarity ?? -1) > best.similarity);

    if (evaluation.passed && beats) {
      best = { label, match: evaluation.match, scenario, similarity: evaluation.similarity };
    }
  }

  // WARNING: call this before anything is awaited, or a second request can match a scenario meant to answer once.
  if (best !== undefined) {
    onMatch?.(best.scenario);
  }

  return { best, trace };
};

/** The tool results of a request by name, as function replies and templates read them. */
export const toolResultsByName = (results: MockToolResultContent[]) => {
  const byName: Record<string, JsonValue> = {};

  for (const result of results) {
    byName[result.toolName] = toolResultValue(result);
  }

  return byName;
};
