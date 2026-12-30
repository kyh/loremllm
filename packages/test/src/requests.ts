import type { JsonValue, RequestLog } from "loremllm";

import type { Expected } from "./compare.ts";
import { matches, matchesText } from "./compare.ts";

type Requests = readonly RequestLog[];

export const wasPrompted = (requests: Requests, match: string | RegExp) =>
  requests.some((log) => matchesText(log.request.lastUserMessage, match));

const toolCallsOf = (log: RequestLog) =>
  log.parts.flatMap((part) => (part.type === "tool-call" ? [part] : []));

export const hasRequestedTool = (requests: Requests, name: string, input?: Expected) =>
  requests
    .flatMap(toolCallsOf)
    .some((call) => call.toolName === name && (input === undefined || matches(call.input, input)));

export const hasReceivedToolResult = (requests: Requests, name: string, output?: Expected) =>
  requests
    .flatMap((log) => log.request.toolResults)
    .some(
      (result) =>
        result.toolName === name && (output === undefined || matches(result.output.value, output)),
    );

export const hasMatchedScenario = (requests: Requests, name: string, result?: string) =>
  requests.some((log) => log.scenario === name && (result === undefined || log.result === result));

const shorten = (value: string) => (value.length > 200 ? `${value.slice(0, 200)}…` : value);

const write = (value: JsonValue) => shorten(JSON.stringify(value));

const describeInput = ({ request }: RequestLog) =>
  request.toolResults.length === 0
    ? write(request.lastUserMessage)
    : request.toolResults
        .map((result) => `${result.toolName} returned ${write(result.output.value)}`)
        .join(", ");

const describeAnswer = (log: RequestLog) => {
  if (log.error !== undefined) {
    return log.error;
  }

  return log.parts
    .map((part) => {
      switch (part.type) {
        case "tool-call": {
          return `${part.toolName}(${write(part.input)})`;
        }

        case "json":
        case "reasoning":
        case "text": {
          return write(part.text);
        }

        case "error": {
          return `error ${part.status}`;
        }

        case "fault": {
          return part.fault;
        }

        default: {
          return "";
        }
      }
    })
    .filter((part) => part !== "")
    .join(", ");
};

/** Every request and its answer, a line or two each, for a failed assertion to print. */
export const describeRequests = (requests: Requests) =>
  requests.length === 0
    ? "The mock got no requests."
    : [
        `The mock got ${requests.length} ${requests.length === 1 ? "request" : "requests"}:`,
        ...requests.map((log, index) => {
          const answeredBy = [log.scenario ?? "no scenario", log.result]
            .filter((name) => name !== undefined)
            .join("/");

          return `  ${index + 1}. ${describeInput(log)}\n     ${answeredBy}: ${describeAnswer(log)}`;
        }),
      ].join("\n");
