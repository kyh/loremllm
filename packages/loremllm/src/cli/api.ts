import { z } from "zod";

import { jsonValue } from "../json.ts";
import type { JsonValue } from "../types.ts";
import type { CliContext } from "./context.ts";
import { findKey, settingsOf } from "./credentials.ts";
import { CliError } from "./load.ts";

const problem = z.object({ detail: z.string() });

interface Call {
  body?: JsonValue;
  key?: string;
  method?: "POST" | "PUT";
  path: string;
}

const readJson = async (response: Response) => {
  try {
    return jsonValue.parse(await response.json());
  } catch {
    return null;
  }
};

/** Calls the REST API, and throws what it says went wrong. */
export const callApi = async <ANSWER>(
  context: Pick<CliContext, "env" | "signal">,
  { body, key, method, path }: Call,
  answer: z.ZodType<ANSWER>,
) => {
  const { apiUrl } = settingsOf(context);
  const headers = new Headers();

  if (key !== undefined) {
    headers.set("authorization", `Bearer ${key}`);
  }

  const init: RequestInit = { headers, method: method ?? "GET", signal: context.signal };

  if (body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(body);
  }

  let response: Response;

  try {
    response = await fetch(`${apiUrl}/api/v1${path}`, init);
  } catch (error) {
    context.signal.throwIfAborted();

    throw new CliError(`Can't reach ${apiUrl}.`, { cause: error });
  }

  const received = await readJson(response);

  if (!response.ok) {
    const { data } = problem.safeParse(received);

    throw new CliError(data?.detail ?? `${apiUrl} answered HTTP ${String(response.status)}.`);
  }

  const parsed = answer.safeParse(received);

  if (!parsed.success) {
    throw new CliError(
      `${apiUrl} sent an answer this version doesn't understand. Update the loremllm package.`,
    );
  }

  return parsed.data;
};

/** The REST API as the project this directory works with. */
export const openProject = async (context: CliContext, project: string | undefined) => {
  const key = await findKey(context, project);

  return async <ANSWER>(call: Omit<Call, "key">, answer: z.ZodType<ANSWER>) =>
    await callApi(context, { ...call, key }, answer);
};
