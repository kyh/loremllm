/**
 * The OTP input's verification lifecycle:
 * `idle` (typing) → `verifying` (the code is locked while `verify` runs) →
 * `success` (holds the value handed to `onSuccess`) or `error` (shakes, then `reset` clears back to `idle`).
 */
export type OtpState =
  | { phase: "idle"; value: string }
  | { phase: "verifying"; value: string }
  | { phase: "error"; value: string }
  | { phase: "success"; value: string; accepted: string };

export type OtpPhase = OtpState["phase"];

export type OtpEvent =
  | { type: "change"; value: string }
  | { type: "submit" }
  | { type: "settle"; result: boolean | string }
  | { type: "reset" };

export const initialOtpState = (value: string) => ({ phase: "idle", value }) satisfies OtpState;

/** Whether the typed code is ready to verify: idle, and every cell filled. */
export const isOtpComplete = (state: OtpState, length: number) =>
  state.phase === "idle" && state.value.length === length;

const settle = (state: OtpState, result: boolean | string) => {
  if (result === false) {
    return { phase: "error", value: state.value } satisfies OtpState;
  }

  return {
    accepted: result === true ? state.value : result,
    phase: "success",
    value: state.value,
  } satisfies OtpState;
};

type OtpTransition = (state: OtpState, event: OtpEvent) => OtpState;

export const otpReducer: OtpTransition = (state, event) => {
  switch (event.type) {
    case "change": {
      return state.phase === "idle" && state.value !== event.value
        ? initialOtpState(event.value)
        : state;
    }

    case "submit": {
      return state.phase === "idle"
        ? ({ phase: "verifying", value: state.value } satisfies OtpState)
        : state;
    }

    case "settle": {
      return state.phase === "verifying" ? settle(state, event.result) : state;
    }

    case "reset": {
      return state.phase === "error" ? initialOtpState("") : state;
    }

    default: {
      return state;
    }
  }
};
