import type { env } from "../env.ts";

// WARNING: Vercel overwrites this header on every request; anywhere else a client can send it, so trust it only on Vercel.
const VERCEL_CLIENT_IP_HEADER = "x-vercel-forwarded-for";

/**
 * better-auth's `advanced.ipAddress`, which keys its rate limits. Off Vercel no forwarded header
 * is trusted (better-auth's default, `x-forwarded-for`, is one a client can send): behind another
 * proxy, list the header it sets on every request, or its addresses as `trustedProxies`.
 */
export const clientIpOptionsOf = ({ VERCEL }: Pick<typeof env, "VERCEL">) => ({
  ipAddressHeaders: VERCEL === undefined ? [] : [VERCEL_CLIENT_IP_HEADER],
});
