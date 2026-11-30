---
name: practices-better-auth
description: How this repo does better-auth and the public docs each convention follows (the route handler, session types, base URL and rate limiting). Use before changing how better-auth is set up or where its URL and client IP come from, so the change follows the current upstream guide.
---

# better-auth practices

How this repo does it, and the public guide each choice follows. Each row is a convention, where it lives, and the upstream page that documents it.

- **Read the linked page before you build.** The link is the source of truth, not the row. If upstream has moved on, follow upstream and update the row.
- **Change the row with the code.** Adopting, dropping or changing a convention changes its row in the same commit.
- **No row without a link.** Where upstream is silent, the row says what the choice rests on instead.

| Practice                                                                                                                                                                                                                                                                           | Where                                         | Upstream                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| The Next route hands requests to the instance through `toNextJsHandler(auth)`.                                                                                                                                                                                                     | `apps/web/src/app/api/auth/[...all]/route.ts` | [Next.js integration](https://www.better-auth.com/docs/integrations/next)                                                                     |
| Session types come from the instance's `$Infer`.                                                                                                                                                                                                                                   | `packages/service/src/auth/auth.ts`           | [TypeScript](https://www.better-auth.com/docs/concepts/typescript)                                                                            |
| The base URL is `BETTER_AUTH_URL` when set, else derived from the Vercel deployment, else `http://localhost:$PORT`.                                                                                                                                                                | `packages/service/src/auth/app-url.ts`        | [Options](https://www.better-auth.com/docs/reference/options)                                                                                 |
| Rate limiting trusts only a client-IP header the platform sets on every request: `x-vercel-forwarded-for`, and only on Vercel. Elsewhere it trusts none (`ipAddressHeaders: []`), so a production server off Vercel shares one bucket per path until its proxy's header is listed. | `packages/service/src/auth/client-ip.ts`      | [Rate limit](https://www.better-auth.com/docs/concepts/rate-limit), [Vercel request headers](https://vercel.com/docs/headers/request-headers) |
