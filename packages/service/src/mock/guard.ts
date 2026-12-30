import { createContext, Script } from "node:vm";
import type { MockEngineOptions } from "loremllm";
import { MockProblemError } from "loremllm";
import { z } from "zod";

const BUDGET_MS = 250;

const script = new Script("run()");

interface Sandbox {
  run?: () => void;
}

const sandbox: Sandbox = {};

const context = createContext(sandbox);

const tooSlow = () =>
  new MockProblemError(
    "internal",
    "This mock took too long to work out its reply. Simplify its RegExps, or make its reply shorter.",
  );

const timedOut = z.object({ code: z.literal("ERR_SCRIPT_EXECUTION_TIMEOUT") });

/**
 * A guard for one request. Mocks come from people we don't know, and a RegExp of theirs can take
 * years to fail (`/^(a+)+$/`). Only `node:vm`'s timeout can stop one that is already running, so
 * each step runs under it, and the steps of a request share one budget.
 */
export const createGuard = (budgetMs = BUDGET_MS) => {
  let left = budgetMs;

  const guard: NonNullable<MockEngineOptions["guard"]> = (run) => {
    if (left <= 0) {
      throw tooSlow();
    }

    const answers: { value: ReturnType<typeof run> }[] = [];

    sandbox.run = () => {
      answers.push({ value: run() });
    };

    const startedAt = performance.now();

    try {
      script.runInContext(context, { timeout: Math.ceil(left) });
    } catch (error) {
      if (timedOut.safeParse(error).success) {
        throw tooSlow();
      }

      throw error;
    } finally {
      delete sandbox.run;
      left -= performance.now() - startedAt;
    }

    const [answer] = answers;

    if (answer === undefined) {
      throw new MockProblemError("internal", "The mock gave no answer.");
    }

    return answer.value;
  };

  return guard;
};
