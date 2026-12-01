import { cache } from "react";
import { headers } from "next/headers";
import { auth } from "@repo/service/auth/auth";

/**
 * RSC-only session helper. It reads `next/headers`, so it lives
 * in the web app rather than @repo/service — keeping the service package
 * transport-agnostic. React `cache` dedupes the lookup within a single request.
 */
export const getSession = cache(
  async () => await auth.api.getSession({ headers: await headers() }),
);
