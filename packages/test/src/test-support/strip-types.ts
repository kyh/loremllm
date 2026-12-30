import { stripTypeScriptTypes } from "node:module";

/** A Jest transform that does what Node does with a `.ts` file. */
export const process = (code: string) => ({ code: stripTypeScriptTypes(code) });
