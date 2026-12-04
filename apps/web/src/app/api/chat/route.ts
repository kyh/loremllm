import { COMMON_ERROR_STATUSES, ORPCError } from "@orpc/server";
import { z } from "zod";

import { loremIpsum } from "lorem-ipsum";

import { findBestMatch } from "#/lib/best-match.ts";
import { problemResponse } from "#/lib/problem.ts";
import { siteConfig } from "#/lib/site-config.ts";

import { streamMarkdownResponse } from "./markdown-stream.ts";
import { parseRequestPayload, PayloadError } from "./schema.ts";

const errorCode = z.string();

const jsonBody = z.json();

const orpcErrorStatus: Record<string, number | undefined> = COMMON_ERROR_STATUSES;

// WARNING: never echo Origin or allow credentials here: a "chat" request reads a private collection for its signed-in member.
const CORS_HEADERS = {
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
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

    let status = 500;

    if (error instanceof PayloadError) {
      status = 400;
    } else if (error instanceof ORPCError) {
      const code = errorCode.safeParse(error.code);
      status = (code.success ? orpcErrorStatus[code.data] : undefined) ?? 500;
    }

    return applyCors(
      problemResponse(status, error instanceof Error ? error.message : "Unknown error"),
    );
  }
};
