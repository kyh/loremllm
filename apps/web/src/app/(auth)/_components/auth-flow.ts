/**
 * The sign-in form's steps: pick a method (Github, or an email that gets a
 * code), then enter the code. Each step carries only the request it can have
 * in flight, so a Github redirect and a code resend can never overlap.
 */
export type AuthFlow =
  | { step: "method"; github: "idle" | "redirecting" }
  | { step: "code"; email: string; resend: "idle" | "sending" };

export type AuthFlowEvent =
  | { type: "github-started" }
  | { type: "github-settled" }
  | { type: "code-sent"; email: string }
  | { type: "back" }
  | { type: "resend-started" }
  | { type: "resend-settled" };

export const initialAuthFlow = { github: "idle", step: "method" } satisfies AuthFlow;

type AuthFlowTransition = (flow: AuthFlow, event: AuthFlowEvent) => AuthFlow;

export const authFlowReducer: AuthFlowTransition = (flow, event) => {
  switch (event.type) {
    case "github-started": {
      return flow.step === "method" ? { github: "redirecting", step: "method" } : flow;
    }

    case "github-settled": {
      return flow.step === "method" ? initialAuthFlow : flow;
    }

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
