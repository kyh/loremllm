import path from "node:path";

// WARNING: a `file:` database URL counts from a workspace's folder, and @repo/db opens it on import: import this first.
process.chdir(path.join(import.meta.dirname, "../packages/service"));
