export type ProblemType =
  | "internal"
  | "invalid-request"
  | "mock-not-found"
  | "no-scenario-matched"
  | "reply-schema-mismatch";

const PROBLEMS = {
  internal: { status: 500, title: "Internal error" },
  "invalid-request": { status: 400, title: "Invalid request" },
  "mock-not-found": { status: 404, title: "Mock not found" },
  "no-scenario-matched": { status: 404, title: "No scenario matched" },
  "reply-schema-mismatch": { status: 422, title: "Reply doesn't fit the schema" },
} satisfies Record<ProblemType, { status: number; title: string }>;

const DOCS = "https://www.loremllm.com/docs/mocks/endpoints";

/** Something LoremLLM itself couldn't do, as opposed to an error a scenario scripts. */
export class MockProblemError extends Error {
  readonly type: ProblemType;

  constructor(type: ProblemType, message: string) {
    super(message);
    this.name = "MockProblemError";
    this.type = type;
  }

  get status() {
    return PROBLEMS[this.type].status;
  }

  /**
   * An RFC 9457 body. `error` repeats the detail where OpenAI's and Anthropic's SDKs look for a
   * message, so it shows up in the exception they throw.
   */
  toResponse(headers: Record<string, string> = {}) {
    const { status, title } = PROBLEMS[this.type];

    return Response.json(
      {
        detail: this.message,
        error: { message: this.message, type: this.type },
        status,
        title,
        type: `${DOCS}#${this.type}`,
      },
      { headers: { ...headers, "content-type": "application/problem+json" }, status },
    );
  }
}

export const toProblem = (error: Error) =>
  error instanceof MockProblemError ? error : new MockProblemError("internal", error.message);

/** What was thrown, as an Error. */
export const asError = (thrown: unknown): thrown is Error => thrown instanceof Error;
