/**
 * The sign-in form's steps: enter an email, then the code sent to it. Only the
 * code step can have a resend in flight, so only it carries one.
 */
export type AuthFlow =
  | { step: "email" }
  | { step: "code"; email: string; resend: "idle" | "sending" };

export type AuthFlowEvent =
  | { type: "code-sent"; email: string }
  | { type: "back" }
  | { type: "resend-started" }
  | { type: "resend-settled" };

export const initialAuthFlow = { step: "email" } satisfies AuthFlow;

type AuthFlowTransition = (flow: AuthFlow, event: AuthFlowEvent) => AuthFlow;

export const authFlowReducer: AuthFlowTransition = (flow, event) => {
  switch (event.type) {
    case "code-sent": {
      return { email: event.email, resend: "idle", step: "code" };
    }

    case "back": {
      return initialAuthFlow;
    }

    case "resend-started": {
      return flow.step === "code" ? { ...flow, resend: "sending" } : flow;
    }

    case "resend-settled": {
      return flow.step === "code" ? { ...flow, resend: "idle" } : flow;
    }

    default: {
      return flow;
    }
  }
};
