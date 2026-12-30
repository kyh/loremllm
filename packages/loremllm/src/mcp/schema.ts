import { jsonObject } from "../json.ts";
import type { JsonObject } from "../types.ts";
import type { McpSchemaSource } from "./types.ts";

export const isSchemaSource = <VALUE>(value: VALUE): value is McpSchemaSource & VALUE =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  "~standard" in value;

/** The JSON Schema a tool lists. */
export const toJsonSchema = (schema: JsonObject | McpSchemaSource) => {
  if (!isSchemaSource(schema)) {
    return schema;
  }

  return jsonObject.parse(schema["~standard"].jsonSchema.input({ target: "draft-2020-12" }));
};
