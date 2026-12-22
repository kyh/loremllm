import type { Config } from "drizzle-kit";

import { tursoAuthToken, tursoDatabaseUrl } from "./src/env.ts";

export default {
  dbCredentials: {
    authToken: tursoAuthToken(),
    url: tursoDatabaseUrl() ?? "",
  },
  dialect: "turso",
  out: "./drizzle",
  schema: ["./src/drizzle-schema-auth.ts", "./src/drizzle-schema.ts"],
} satisfies Config;
