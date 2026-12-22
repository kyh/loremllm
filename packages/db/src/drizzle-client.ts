import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import { relations } from "./drizzle-relations.ts";
import { tursoAuthToken, tursoUrl } from "./env.ts";

const client = createClient({
  authToken: tursoAuthToken(),
  url: tursoUrl() ?? "",
});

export const db = drizzle({ client, relations });

export type Db = typeof db;
