import { after } from "next/server";
import { answerMockRequest } from "@repo/service/mock/mock-host";

import { EXPOSED_LIMIT_HEADERS, platformLimitHeaders } from "#/lib/platform-limit.ts";
import { providerProblemResponse } from "#/lib/problem.ts";
import { serviceFailure } from "#/lib/service-failure.ts";

// WARNING: any site may call a mock, so never read the session here or allow credentials.
const refuse = (error: Error | undefined) => {
  const { detail, type } = serviceFailure(error);

  if (type === "internal") {
    console.error("Error answering for a hosted mock:", error);
  }

  return providerProblemResponse(type, detail, {
    ...platformLimitHeaders(error),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": EXPOSED_LIMIT_HEADERS,
    "Cache-Control": "no-store",
  });
};

const answer = async (
  request: Request,
  context: RouteContext<"/m/[project]/[mock]/[[...path]]">,
) => {
  const { mock, path = [], project } = await context.params;

  try {
    return await answerMockRequest(
      request,
      { mock: decodeURIComponent(mock), path: `/${path.join("/")}`, project },
      after,
    );
  } catch (error) {
    return refuse(error instanceof Error ? error : undefined);
  }
};

export const DELETE = answer;
export const GET = answer;
export const OPTIONS = answer;
export const POST = answer;
