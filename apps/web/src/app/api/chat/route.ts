import { COMMON_ERROR_STATUS_MAP, ORPCError } from "@orpc/server";
import { z } from "zod";

import { problemResponse } from "#/lib/problem.ts";
import { siteConfig } from "#/lib/site-config.ts";

import { handleChatQuery } from "./chat-handler.ts";
import { handleLoremGeneration } from "./lorem-handler.ts";
import { handleMarkdownParsing } from "./markdown-handler.ts";
import { parseRequestPayload, PayloadError } from "./schema.ts";
import { extractUserQuery } from "./utils.ts";

const errorCode = z.string();

const jsonBody = z.json();

const orpcErrorStatus: Record<string, number | undefined> = COMMON_ERROR_STATUS_MAP;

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

    switch (payload.type) {
      case "markdown": {
        const response = handleMarkdownParsing(payload.data.markdown);

        return applyCors(response);
      }

      case "chat": {
        try {
          const userQuery = extractUserQuery(payload.data.messages ?? []);

          const response = await handleChatQuery(userQuery, payload.data.collectionId);

          return applyCors(response);
        } catch (error) {
          if (error instanceof Error && error.message === "No matching response found") {
            return applyCors(problemResponse(404, "No matching response found"));
          }

          throw error;
        }
      }

      case "lorem": {
        const { messages: _messages, ...params } = payload.data;
        const response = handleLoremGeneration(params);

        return applyCors(response);
      }

      default: {
        const _exhaustiveCheck: never = payload;

        return _exhaustiveCheck;
      }
    }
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
