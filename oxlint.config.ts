import { defineConfig } from "oxlint";
import outtrue from "outtrue/configs/strict.json" with { type: "json" };
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";
import next from "ultracite/oxlint/next";
import react from "ultracite/oxlint/react";

const noDatabase = {
  group: ["@repo/db", "@repo/db/**"],
  message: "Only @repo/service talks to the database. Go through an oRPC procedure.",
};

const noService = {
  group: ["@repo/service", "@repo/service/**"],
  message: "@repo/service is server code. Type against @repo/contract.",
};

export default defineConfig({
  extends: [core, react, antiSlop, landmines],
  jsPlugins: [...landmines.jsPlugins, ...outtrue.jsPlugins, "./scripts/lint/loremllm-plugin.ts"],
  settings: {
    outtrue: {
      alias: { "#/": "src/", "@repo/ui/components/": "../../packages/ui/src/components/" },
      primitives: ["@repo/ui/components/", "src/components"],
    },
  },
  options: { denyWarnings: true, reportUnusedDisableDirectives: "error", typeAware: true },
  ignorePatterns: [...(core.ignorePatterns ?? []), ".source", ".claude", ".codex", ".agents"],
  overrides: [
    {
      files: ["apps/**", "packages/**"],
      rules: {
        ...outtrue.rules,
        "outtrue/index-in-sync": "off",
        "outtrue/layout-only-classname": [
          "error",
          {
            allow: ["^capitalize$", "^cursor-"],
            allowFor: {
              Logo: ["^bg-", "^rounded-", "^text-"],
              Spinner: ["^text-"],
            },
          },
        ],
        "outtrue/logical-properties": "off",
        "outtrue/text-contrast": ["error", { level: "AA" }],
      },
    },
    {
      files: ["**/env.ts"],
      rules: { "node/no-process-env": "off" },
    },
    { files: ["apps/web/**"], plugins: next.plugins, rules: next.rules },
    { files: ["apps/web/**"], rules: { "outtrue/primitive-naming": "off" } },
    {
      files: ["apps/web/**"],
      rules: { "no-restricted-imports": ["error", { patterns: [noDatabase] }] },
    },
    {
      files: ["packages/ui/**"],
      rules: { "no-restricted-imports": ["error", { patterns: [noDatabase, noService] }] },
    },
    {
      files: ["packages/ui/**"],
      rules: {
        "outtrue/layout-only-classname": "off",
        "outtrue/no-important": ["error", { allow: ["^top-1/2!$"] }],
        "outtrue/no-reach-in-selectors": "off",
      },
    },
  ],
  rules: {
    "anti-slop/require-safety-comment-for-type-assertion": "off",
    "import/extensions": ["error", "always", { checkTypeImports: true, ignorePackages: true }],
    "loremllm/no-auth-fetch-options": "error",
    "loremllm/no-server-actions": "error",
    "node/no-process-env": "error",
    "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
    "typescript/no-floating-promises": [
      "error",
      {
        allowForKnownSafeCalls: [
          { from: "package", package: "node:test", name: ["describe", "it", "suite", "test"] },
        ],
      },
    ],
    "typescript/switch-exhaustiveness-check": [
      "error",
      { considerDefaultExhaustiveForUnions: true },
    ],
  },
});
