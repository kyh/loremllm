import type { ContractClient } from "@repo/contract";
import { claimLoginInput, createApiKeyInput } from "@repo/contract/api-key/api-key-schema";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

export const jsonObject = z.record(z.string(), z.json());

/** Where the routes below start. */
export const REST_PREFIX = "/api/v1";

interface Call {
  body: () => Promise<z.infer<typeof jsonObject>>;
  caller: ContractClient;
  params: Record<string, string>;
  query: Record<string, string>;
}

const managedBy = z.object({ managedBy: z.enum(["config", "dashboard"]).optional() });

const readManagedBy = (query: Record<string, string>) => {
  const parsed = managedBy.safeParse(query);

  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", { message: "managedBy must be config or dashboard." });
  }

  return parsed.data;
};

const parseBody = <INPUT>(schema: z.ZodType<INPUT>, body: z.infer<typeof jsonObject>) => {
  const input = schema.safeParse(body);

  if (!input.success) {
    throw new ORPCError("BAD_REQUEST", { data: { issues: input.error.issues } });
  }

  return input.data;
};

interface Route {
  method: "DELETE" | "GET" | "PATCH" | "POST" | "PUT";
  /** Below `/api/v1`, with `:name` for what varies. */
  path: string;
  status?: number;
  summary: string;
  /** Takes no key: it is how the command line gets one. */
  isPublic?: true;
  /** What the JSON body holds. A route without it takes no body. */
  body?: string;
  run: (call: Call) => Promise<object>;
}

/** Every REST route, each one procedure of the contract. */
export const REST_ROUTES: Route[] = [
  {
    method: "GET",
    path: "/mocks",
    summary: "List the project's mocks",
    run: async ({ caller }) => await caller.mock.list(),
  },
  {
    method: "POST",
    path: "/mocks",
    summary: "Create a mock",
    body: "A mock as JSON, with its `slug`",
    run: async ({ body, caller, query }) =>
      await caller.mock.create({ ...readManagedBy(query), definition: await body() }),
    status: 201,
  },
  {
    method: "GET",
    path: "/mocks/:mock",
    summary: "Get a mock and its definition",
    run: async ({ caller, params: { mock = "" } }) => await caller.mock.byId({ mock }),
  },
  {
    method: "PUT",
    path: "/mocks/:mock",
    summary: "Publish a mock's next version, or create it",
    body: "The whole mock as JSON",
    run: async ({ body, caller, params: { mock = "" }, query }) =>
      await caller.mock.replace({ ...readManagedBy(query), definition: await body(), mock }),
  },
  {
    method: "PATCH",
    path: "/mocks/:mock",
    summary: "Change some fields of a mock",
    body: "The fields to replace. `null` removes one",
    run: async ({ body, caller, params: { mock = "" }, query }) =>
      await caller.mock.update({ ...readManagedBy(query), changes: await body(), mock }),
  },
  {
    method: "DELETE",
    path: "/mocks/:mock",
    summary: "Delete a mock, with its versions and requests",
    run: async ({ caller, params: { mock = "" } }) => await caller.mock.delete({ mock }),
  },
  {
    method: "GET",
    path: "/mocks/:mock/versions",
    summary: "List a mock's versions",
    run: async ({ caller, params: { mock = "" } }) => await caller.mock.versions({ mock }),
  },
  {
    method: "POST",
    path: "/mocks/:mock/versions/:version/restore",
    summary: "Publish an earlier version again",
    run: async ({ caller, params: { mock = "", version } }) =>
      await caller.mock.restore({ mock, version }),
  },
  {
    method: "GET",
    path: "/mocks/:mock/requests",
    summary: "List a mock's requests, newest first",
    run: async ({ caller, params: { mock = "" }, query }) =>
      await caller.mock.requests({ ...query, mock }),
  },
  {
    method: "GET",
    path: "/mocks/:mock/requests/:id",
    summary: "Get a request with its trace, reply and chunks",
    run: async ({ caller, params: { id = "", mock = "" } }) =>
      await caller.mock.request({ id, mock }),
  },
  {
    method: "DELETE",
    path: "/mocks/:mock/conversations",
    summary: "Forget every conversation of a mock",
    run: async ({ caller, params: { mock = "" } }) =>
      await caller.mock.resetConversations({ mock }),
  },
  {
    method: "DELETE",
    path: "/mocks/:mock/conversations/:conversation",
    summary: "Forget one conversation",
    run: async ({ caller, params: { conversation, mock = "" } }) =>
      await caller.mock.resetConversations({ conversation, mock }),
  },
  {
    method: "GET",
    path: "/keys",
    summary: "List the project's keys, without their secrets",
    run: async ({ caller }) => await caller.apiKey.list(),
  },
  {
    method: "POST",
    path: "/keys",
    summary: "Create a key",
    body: "A `name` and a list of `scopes`",
    run: async ({ body, caller }) =>
      await caller.apiKey.create(parseBody(createApiKeyInput, await body())),
    status: 201,
  },
  {
    method: "DELETE",
    path: "/keys/:id",
    summary: "Revoke a key",
    run: async ({ caller, params: { id = "" } }) => await caller.apiKey.revoke({ id }),
  },
  {
    isPublic: true,
    method: "POST",
    path: "/login",
    summary: "Take the key of a login approved in the browser",
    body: "The `secret` whose SHA-256 was approved",
    run: async ({ body, caller }) =>
      await caller.apiKey.claimLogin(parseBody(claimLoginInput, await body())),
  },
];
