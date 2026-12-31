import { appRouter, createORPCContext } from "@repo/service";
import type { ORPCContext } from "@repo/service";
import { createApiContext } from "@repo/service/api-key/api-context";
import { createRouterClient, ORPCError } from "@orpc/server";
import { platformLimitHeaders } from "#/lib/platform-limit.ts";
import { problemResponse, typedProblemResponse } from "#/lib/problem.ts";
import { serviceFailure } from "#/lib/service-failure.ts";
import { jsonObject, REST_PREFIX, REST_ROUTES } from "./rest-routes.ts";

const MAX_BODY_CHARS = 1024 * 1024;

const callerFor = (context: ORPCContext) => createRouterClient(appRouter, { context });

const readBody = async (request: Request) => {
  const text = await request.text();

  if (text.length > MAX_BODY_CHARS) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", { message: "A request can be at most 1 MB." });
  }

  try {
    return jsonObject.parse(JSON.parse(text));
  } catch {
    throw new ORPCError("BAD_REQUEST", { message: "The request body must be a JSON object." });
  }
};

const matchPath = (path: string, pathname: string) => {
  const expected = path.split("/");
  const actual = pathname.slice(REST_PREFIX.length).split("/");

  if (expected.length !== actual.length) {
    return null;
  }

  const params: Record<string, string> = {};

  for (const [index, segment] of expected.entries()) {
    const value = actual[index] ?? "";

    if (segment.startsWith(":") && value !== "") {
      params[segment.slice(1)] = decodeURIComponent(value);
    } else if (segment !== value) {
      return null;
    }
  }

  return params;
};

const findRoute = (method: string, pathname: string) => {
  const matching = REST_ROUTES.flatMap((route) => {
    const params = matchPath(route.path, pathname);

    return params === null ? [] : [{ params, route }];
  });

  return {
    allowed: matching.map(({ route }) => route.method),
    found: matching.find(({ route }) => route.method === method),
  };
};

/** Answers one request to the REST API with JSON, or with a problem document. */
export const answerRestRequest = async (request: Request) => {
  try {
    const url = new URL(request.url);
    const { allowed, found } = findRoute(request.method, url.pathname);

    if (found === undefined) {
      return allowed.length === 0
        ? problemResponse(404, `The REST API has nothing at ${url.pathname}.`)
        : problemResponse(405, `${url.pathname} takes ${allowed.join(", ")}.`, {
            Allow: allowed.join(", "),
          });
    }

    const { params, route } = found;

    const answer = await route.run({
      body: async () => await readBody(request),
      caller: callerFor(
        route.isPublic === true
          ? await createORPCContext({ headers: new Headers(), session: null })
          : await createApiContext(request.headers),
      ),
      params,
      query: Object.fromEntries(url.searchParams),
    });

    return Response.json(answer, {
      headers: { "Cache-Control": "no-store" },
      status: route.status ?? 200,
    });
  } catch (error) {
    const failure = error instanceof Error ? error : undefined;
    const { detail, type } = serviceFailure(failure);

    if (type === "internal") {
      console.error("Error answering a REST request:", error);
    }

    return typedProblemResponse(type, detail, platformLimitHeaders(failure));
  }
};
