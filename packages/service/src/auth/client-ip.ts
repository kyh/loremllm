import { normalizeIP } from "@better-auth/core/utils/ip";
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
 * none elsewhere, for the same reason as {@link clientIpOptionsOf}. Normalized as better-auth keys
 * its own limits, so an IPv6 client counts per /64 rather than per address it can rotate through.
 */
export const clientIpOf = (headers: Headers, { VERCEL }: VercelEnv) => {
  const ip = VERCEL === undefined ? undefined : ipAddress(headers);

  return ip === undefined ? undefined : normalizeIP(ip);
};
