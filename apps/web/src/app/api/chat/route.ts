import { z } from "zod";

import { loremIpsum } from "lorem-ipsum";

import { findBestMatch, matchFailureType } from "#/lib/best-match.ts";
import { EXPOSED_LIMIT_HEADERS, platformLimitHeaders } from "#/lib/platform-limit.ts";
import { problemResponse, typedProblemResponse } from "#/lib/problem.ts";
import { siteConfig } from "#/lib/site-config.ts";

import { streamMarkdownResponse } from "./markdown-stream.ts";
import { parseRequestPayload, PayloadError } from "./schema.ts";

const jsonBody = z.json();

// WARNING: never echo Origin or allow credentials here: a "chat" request reads a private collection for its signed-in member.
const CORS_HEADERS = {
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": EXPOSED_LIMIT_HEADERS,
};

const applyCors = (response: Response) => {
  const headers = new Headers(response.headers);

  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    headers.set(name, value);
  }

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

const readJsonBody = async (request: Request) => {
  try {
    const body: unknown = await request.json();

    return jsonBody.parse(body);
  } catch {
    throw new PayloadError("Request body must be valid JSON");
  }
};

const respond = async (request: ReturnType<typeof parseRequestPayload>) => {
  switch (request.type) {
    case "markdown": {
      return streamMarkdownResponse(request.markdown);
    }

    case "lorem": {
      return streamMarkdownResponse(loremIpsum(request.params));
    }

    case "chat": {
      const match = await findBestMatch(request.collectionId, request.query);

      return streamMarkdownResponse(match.output, {
        messageMetadata: {
          interactionId: match.id,
          similarity: match.similarity,
          title: match.title,
        },
        prompt: request.query,
      });
    }

    default: {
      const _exhaustive: never = request;

      return _exhaustive;
    }
  }
};

const failureResponse = (error: Error) => {
  const type =
    error instanceof PayloadError ? "invalid-request" : (matchFailureType(error) ?? "internal");

  return typedProblemResponse(type, error.message, platformLimitHeaders(error));
};

export const OPTIONS = () => applyCors(new Response(null, { status: 200 }));

export const GET = () =>
  applyCors(
    problemResponse(405, `Use POST with a JSON body. See ${siteConfig.url}/docs.`, {
      Allow: "POST, OPTIONS",
    }),
  );

export const POST = async (request: Request) => {
  try {
    const payload = parseRequestPayload(await readJsonBody(request));

    return applyCors(await respond(payload));
  } catch (error) {
    console.error("Error processing request:", error);

    return applyCors(failureResponse(error instanceof Error ? error : new Error("Unknown error")));
  }
};
