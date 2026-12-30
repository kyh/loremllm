/** What a spawned server inherits, with `added` over it. */
export const childEnv = (added: Record<string, string> = {}) => ({ ...process.env, ...added });
