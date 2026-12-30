import type { ErrorPart } from "../types.ts";

const ERROR_KINDS = new Map([
  [400, { code: null, message: "Invalid request.", type: "invalid_request_error" }],
  [
    401,
    {
      code: "invalid_api_key",
      message: "Incorrect API key provided.",
      type: "invalid_request_error",
    },
  ],
  [403, { code: null, message: "You don't have access to this.", type: "invalid_request_error" }],
  [
    404,
    {
      code: "model_not_found",
      message: "The model does not exist.",
      type: "invalid_request_error",
    },
  ],
  [429, { code: "rate_limit_exceeded", message: "Rate limit reached.", type: "rate_limit_error" }],
  [
    503,
    {
      code: "service_unavailable",
      message: "The engine is currently overloaded.",
      type: "server_error",
    },
  ],
]);

export const openAIError = (part: ErrorPart) => {
  const kind = ERROR_KINDS.get(part.status) ?? {
    code: null,
    message: "The server had an error while processing your request.",
    type: part.status >= 500 ? "server_error" : "invalid_request_error",
  };

  return { error: { ...kind, message: part.message ?? kind.message, param: null } };
};
