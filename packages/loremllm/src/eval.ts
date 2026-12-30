import type { RequestLog } from "./engine.ts";

/** How often one scorer passed, over the samples whose task finished. */
export interface ScorerReport {
  /** The share of samples it gave `true` or 1. */
  passRate: number;
  /** The average score, for a scorer that returns part marks. */
  mean: number;
  /** How many samples it didn't pass. */
  failures: number;
}

/** How the samples that drew one weighted result did. */
export interface ResultReport {
  samples: number;
  passRate: number;
}

export interface EvalFailure {
  /** Replays this sample: run the eval with this seed and one sample. */
  seed: string;
  /** The weighted results the sample drew, each as `scenario/result`. */
  routes: string[];
  /** What each scorer gave it. Empty when the task threw. */
  scores: Record<string, number>;
  /** What the task threw, or undefined when it finished. */
  error: string | undefined;
  requests: RequestLog[];
}

export interface EvalReport {
  name: string;
  seed: string;
  samples: number;
  durationMs: number;
  /** The share of samples where the task finished and every scorer passed. */
  passRate: number;
  /** The pass rate the eval asks for. */
  minPassRate: number;
  /** Whether `passRate` reached it. */
  passed: boolean;
  scorers: Record<string, ScorerReport>;
  /** By weighted result, as `scenario/result`. A sample that drew several counts for each. */
  byResult: Record<string, ResultReport>;
  failures: EvalFailure[];
}

export interface EvalRunOptions {
  /** How many times to run the task, in place of the eval's own number. */
  samples?: number;
  /** The same seed draws the same samples. Without one, every run draws new ones. */
  seed?: string;
}

/** What an eval file exports, and `loremllm eval` runs. `defineEval` in `@loremllm/test` makes one. */
export interface Eval {
  name: string;
  run: (options?: EvalRunOptions) => Promise<EvalReport>;
}
