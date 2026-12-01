import { ipAddress } from "@vercel/functions";

import type { env } from "../env.ts";

// WARNING: Vercel overwrites this header on every request; anywhere else a client can send it, so trust it only on Vercel.
const VERCEL_CLIENT_IP_HEADER = "x-vercel-forwarded-for";

type VercelEnv = Pick<typeof env, "VERCEL">;

/**
 * better-auth's `advanced.ipAddress`, which keys its rate limits. Off Vercel no forwarded header
 * is trusted (better-auth's default, `x-forwarded-for`, is one a client can send): behind another
 * proxy, list the header it sets on every request, or its addresses as `trustedProxies`.
 */
export const clientIpOptionsOf = ({ VERCEL }: VercelEnv) => ({
  ipAddressHeaders: VERCEL === undefined ? [] : [VERCEL_CLIENT_IP_HEADER],
});

/**
 * The client address the app's own rate limits key on: Vercel's, read by `@vercel/functions`, and
 * none elsewhere, for the same reason as {@link clientIpOptionsOf}.
 */
export const clientIpOf = (headers: Headers, { VERCEL }: VercelEnv) =>
  VERCEL === undefined ? undefined : ipAddress(headers);
