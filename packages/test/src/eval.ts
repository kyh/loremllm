import type {
  Eval,
  EvalFailure,
  EvalReport,
  EvalRunOptions,
  Mock,
  ResultReport,
  ScorerReport,
} from "loremllm";

import { loadMock } from "loremllm/node";

import { isString } from "./guards.ts";
import type { MockLLM } from "./mock-llm.ts";
import { mockLLM } from "./mock-llm.ts";

/** Where a sample landed: the first weighted result it drew, or else its first scenario. */
export interface EvalRoute {
  scenario: string | undefined;
  result: string | undefined;
}

export interface EvalSample<OUTPUT> {
  llm: MockLLM;
  /** What the task returned. */
  output: OUTPUT;
  route: EvalRoute;
}

/** `true` or 1 passes. A number between 0 and 1 is a part mark, which counts in the mean only. */
export type Scorer<OUTPUT> = (
  sample: EvalSample<OUTPUT>,
) => boolean | number | Promise<boolean | number>;

export interface EvalOptions<OUTPUT> {
  name: string;
  /** The mock to run against, or the slug of one in your project. */
  mock: Mock | string;
  /** How many times to run the task. 100 by default. */
  samples?: number;
  /** How many samples run at once. 10 by default. Use 1 when samples share state. */
  concurrency?: number;
  /** How long one sample may take before it fails. 30 seconds by default. */
  timeoutMs?: number;
  /** The share of samples that must pass. 1, all of them, by default. */
  minPassRate?: number;
  /** Runs your code against `llm`. Throwing fails the sample. */
  task: (context: { llm: MockLLM }) => OUTPUT | Promise<OUTPUT>;
  scorers: Record<string, Scorer<OUTPUT>>;
}

interface Sample {
  failure: EvalFailure | undefined;
  routes: string[];
  scores: Map<string, number> | undefined;
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- anything can be thrown
const messageOf = (thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown));

const withTimeout = async <VALUE>(work: Promise<VALUE>, timeoutMs: number) => {
  const { promise, reject } = Promise.withResolvers<never>();

  const timer = setTimeout(() => {
    reject(new Error(`The task didn't finish within ${timeoutMs} ms.`));
  }, timeoutMs);

  try {
    return await Promise.race([work, promise]);
  } finally {
    clearTimeout(timer);
  }
};

const routeOf = ({ requests }: MockLLM) => {
  const log = requests.find((request) => request.result !== undefined) ?? requests[0];
  const route: EvalRoute = { result: log?.result, scenario: log?.scenario };

  return route;
};

const drawnResults = ({ requests }: MockLLM) => [
  ...new Set(
    requests.flatMap((log) =>
      log.scenario === undefined || log.result === undefined
        ? []
        : [`${log.scenario}/${log.result}`],
    ),
  ),
];

const runScorer = async <OUTPUT>(
  name: string,
  scorer: Scorer<OUTPUT>,
  sample: EvalSample<OUTPUT>,
) => {
  let score: number;

  try {
    score = Number(await scorer(sample));
  } catch (error) {
    throw new Error(`The scorer "${name}" threw: ${messageOf(error)}`, { cause: error });
  }

  if (!(score >= 0 && score <= 1)) {
    throw new Error(`The scorer "${name}" must return true, false or a number from 0 to 1.`);
  }

  return [name, score] as const;
};

const runSample = async <OUTPUT>(options: EvalOptions<OUTPUT>, mock: Mock, seed: string) => {
  await using llm = await mockLLM(mock, { seed });

  const finish = (scores: Map<string, number> | undefined, error: string | undefined) => {
    const routes = drawnResults(llm);
    const passed = scores !== undefined && [...scores.values()].every((score) => score === 1);

    const sample: Sample = {
      failure: passed
        ? undefined
        : {
            error,
            requests: [...llm.requests],
            routes,
            scores: Object.fromEntries(scores ?? []),
            seed,
          },
      routes,
      scores,
    };

    return sample;
  };

  let output: OUTPUT;

  try {
    output = await withTimeout(
      Promise.resolve().then(async () => await options.task({ llm })),
      options.timeoutMs ?? 30_000,
    );
  } catch (error) {
    return finish(undefined, messageOf(error));
  }

  const sample = { llm, output, route: routeOf(llm) };

  const scores = await Promise.all(
    Object.entries(options.scorers).map(
      async ([name, scorer]) => await runScorer(name, scorer, sample),
    ),
  );

  return finish(new Map(scores), undefined);
};

const runAll = async <RESULT>(
  count: number,
  concurrency: number,
  run: (index: number) => Promise<RESULT>,
) => {
  const results: RESULT[] = [];
  let next = 0;

  const work: () => Promise<void> = async () => {
    const index = next;
    next += 1;

    if (index < count) {
      results[index] = await run(index);
      await work();
    }
  };

  await Promise.all(Array.from({ length: Math.min(count, concurrency) }, work));

  return results;
};

const rate = (passed: number, total: number) => (total === 0 ? 0 : passed / total);

const reportScorer = (name: string, samples: Sample[]) => {
  const scores = samples.flatMap((sample) => sample.scores?.get(name) ?? []);
  const passed = scores.filter((score) => score === 1).length;

  const report: ScorerReport = {
    failures: scores.length - passed,
    mean: rate(
      scores.reduce((total, score) => total + score, 0),
      scores.length,
    ),
    passRate: rate(passed, scores.length),
  };

  return report;
};

const reportResults = (samples: Sample[]) => {
  const names = [...new Set(samples.flatMap((sample) => sample.routes))];

  return names
    .map((name) => {
      const landed = samples.filter((sample) => sample.routes.includes(name));

      const report: ResultReport = {
        passRate: rate(
          landed.filter((sample) => sample.failure === undefined).length,
          landed.length,
        ),
        samples: landed.length,
      };

      return [name, report] as const;
    })
    .toSorted(([, left], [, right]) => right.samples - left.samples);
};

const newSeed = () => `s_${crypto.randomUUID().slice(0, 8)}`;

const requireWhole = (name: string, value: number) => {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a whole number of at least 1.`);
  }

  return value;
};

/** Runs a task many times against weighted results, and reports how often it held up. */
export const defineEval = <OUTPUT>(options: EvalOptions<OUTPUT>) => {
  const run = async ({ samples: asked, seed = newSeed() }: EvalRunOptions = {}) => {
    const count = requireWhole("samples", asked ?? options.samples ?? 100);
    const concurrency = requireWhole("concurrency", options.concurrency ?? 10);
    const minPassRate = options.minPassRate ?? 1;
    const { mock } = options;
    const loaded = isString(mock) ? await loadMock(mock) : mock;
    const startedAt = performance.now();

    const samples = await runAll(
      count,
      concurrency,
      async (index) => await runSample(options, loaded, index === 0 ? seed : `${seed}:${index}`),
    );

    const failures = samples.flatMap((sample) => sample.failure ?? []);
    const passRate = rate(count - failures.length, count);

    const report: EvalReport = {
      byResult: Object.fromEntries(reportResults(samples)),
      durationMs: performance.now() - startedAt,
      failures,
      minPassRate,
      name: options.name,
      passRate,
      passed: passRate >= minPassRate,
      samples: count,
      scorers: Object.fromEntries(
        Object.keys(options.scorers).map((name) => [name, reportScorer(name, samples)]),
      ),
      seed,
    };

    return report;
  };

  const definition: Eval = { name: options.name, run };

  return definition;
};

/** Runs an eval and resolves its report, for a test to assert on. */
export const runEval = async (definition: Eval, options: EvalRunOptions = {}) =>
  await definition.run(options);
