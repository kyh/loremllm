import type { Config } from "jest";

const config: Config = {
  extensionsToTreatAsEsm: [".ts"],
  setupFilesAfterEnv: ["<rootDir>/../jest.ts"],
  testMatch: ["**/*.jest.ts"],
  transform: { "\\.ts$": "<rootDir>/strip-types.ts" },
};

export default config;
