import type { ImagePart, ResourceLinkPart, ToolErrorPart } from "./types.ts";

/** A tool that failed: a result with `isError`, which the model can read. */
export const toolError = (message: string) =>
  ({ text: message, type: "tool-error" }) satisfies ToolErrorPart;

/** An image a tool returns, as base64. */
export const image = (data: string, mimeType: string) =>
  ({ data, mimeType, type: "image" }) satisfies ImagePart;

/** A link to a resource. */
export const resourceLink = (
  uri: string,
  options: Pick<ResourceLinkPart, "description" | "mimeType" | "name" | "title"> = {},
) => ({ ...options, type: "resource-link", uri }) satisfies ResourceLinkPart;
