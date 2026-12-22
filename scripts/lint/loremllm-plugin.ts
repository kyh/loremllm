import { definePlugin, defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const rootName = (callee: ESTree.Expression | ESTree.Super) => {
  let node = callee;

  while (node.type === "MemberExpression") {
    node = node.object;
  }

  return node.type === "Identifier" ? node.name : undefined;
};

const hasFetchOptions = (argument: ESTree.Argument) =>
  argument.type === "ObjectExpression" &&
  argument.properties.some(
    (property) =>
      property.type === "Property" &&
      property.key.type === "Identifier" &&
      property.key.name === "fetchOptions",
  );

const noAuthFetchOptions = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        if (rootName(node.callee) === "authClient" && node.arguments.some(hasFetchOptions)) {
          context.report({ messageId: "perCall", node });
        }
      },
    };
  },
  meta: {
    docs: { description: "Call authClient one way: it throws by itself, inside a mutation." },
    messages: {
      perCall:
        "authClient already throws on every failure (lib/auth-client.ts). Drop fetchOptions, call it in a TanStack useMutation, and read the failure with authFailureOf (lib/auth-failure.ts).",
    },
    type: "problem",
  },
});

const noServerActions = defineRule({
  create(context) {
    return {
      ExpressionStatement(node) {
        if (node.directive === "use server") {
          context.report({ messageId: "serverAction", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description: "Mutations go through oRPC or the better-auth client, never Server Actions.",
    },
    messages: {
      serverAction:
        "No Server Actions: Add an oRPC procedure (@repo/contract + @repo/service) or call the better-auth client.",
    },
    type: "problem",
  },
});

/** Repo-specific rules, each one a convention a review comment once had to repeat. */
const plugin = definePlugin({
  meta: { name: "loremllm" },
  rules: {
    "no-auth-fetch-options": noAuthFetchOptions,
    "no-server-actions": noServerActions,
  },
});

export default plugin;
