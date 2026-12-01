import { problemResponse } from "#/lib/problem.ts";
import { siteConfig } from "#/lib/site-config.ts";

const notFound = (request: Request) =>
  problemResponse(
    404,
    `No API route at ${new URL(request.url).pathname}. See ${siteConfig.url}/docs and ${siteConfig.url}/openapi.json.`,
  );

export const DELETE = notFound;
export const GET = notFound;
export const HEAD = notFound;
export const PATCH = notFound;
export const POST = notFound;
export const PUT = notFound;
