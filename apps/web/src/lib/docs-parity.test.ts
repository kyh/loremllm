import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { createStaticEveHandler } from "@loremllm/eve";
import { API_KEY_SCOPES } from "@repo/contract/api-key/api-key-schema";
import { z } from "zod";

import {
  ChatRequestSchema,
  LoremRequestSchema,
  MarkdownRequestSchema,
  parseRequestPayload,
} from "#/app/api/chat/schema.ts";
import { REST_PREFIX, REST_ROUTES } from "#/app/api/v1/[...path]/rest-routes.ts";
import * as landing from "#/components/marketing/landing-data.ts";

import { renderLlmsTxt } from "./agent/llms-txt.ts";
import { renderHomeMarkdown, renderProsePageMarkdown } from "./agent/markdown.ts";
import { buildOpenApiDocument } from "./agent/openapi.ts";
import { headingId, prosePages } from "./agent/site-pages.ts";
import { EXPOSED_LIMIT_HEADERS } from "./platform-limit.ts";
import { PROBLEM_TYPES } from "./problem.ts";

const WEB = path.resolve(import.meta.dirname, "../..");
const REPO = path.resolve(WEB, "../..");

const files = (cwd: string, pattern: string) =>
  globSync(pattern, { cwd }).map((file) => file.replaceAll(path.sep, "/"));

const read = (cwd: string, file: string) => readFileSync(path.join(cwd, file), "utf-8");

const matches = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((match) => match.slice(1).map((group) => group ?? ""));

const DOCS = path.join(WEB, "content/docs");

const docs = new Map(
  files(DOCS, "**/*.mdx").map((file) => [
    `/docs/${file.replace(/\.mdx$/u, "")}`.replace(/\/index$/u, ""),
    read(DOCS, file),
  ]),
);

const docsPage = (url: string) => {
  const page = docs.get(url);
  assert.ok(page !== undefined, `${url} is gone: move this check to the page that replaced it`);

  return page;
};

const publicCopy = new Map([
  ...docs,
  ...[
    "README.md",
    ...files(
      REPO,
      "packages/{ai-sdk,anthropic,eve,loremllm,mcp,openai,record,test,transport}/README.md",
    ),
    ...files(REPO, "packages/service/scripts/interactions/*.md"),
    ...files(REPO, "apps/web/src/components/marketing/*.tsx"),
  ].map((file) => [file, read(REPO, file)] as const),
  [
    "landing-data.ts",
    Object.values(landing)
      .map((value) => JSON.stringify(value))
      .join("\n"),
  ],
  ["landing-data.ts code", landing.uiTestCode],
  ["/llms.txt", renderLlmsTxt()],
  ["/openapi.json", JSON.stringify(buildOpenApiDocument())],
  ["/index.md", renderHomeMarkdown()],
  ...prosePages.map((page) => [`${page.path}.md`, renderProsePageMarkdown(page)] as const),
]);

const inCopy = (pattern: RegExp) =>
  [...publicCopy].flatMap(([where, text]) =>
    matches(text, pattern).map((groups) => ({ groups, where })),
  );

const appRoutes = files(path.join(WEB, "src/app"), "**/{page.tsx,route.ts,route.tsx}").map(
  (file) => `/${path.posix.dirname(file)}`.replaceAll(/\/\([^)]+\)/gu, "") || "/",
);

const API_CATCH_ALL = "/api/[...path]";
const DOCS_ROUTE = "/docs/[[...slug]]";

const toPattern = (route: string) =>
  new RegExp(
    `^${route
      .replaceAll(/\/\[\[\.\.\.[^\]]+\]\]/gu, "(?:/.+)?")
      .replaceAll(/\/\[\.\.\.[^\]]+\]/gu, "/.+")
      .replaceAll(/\/\[[^\]]+\]/gu, "/[^/]+")
      .replaceAll(/\.(?=txt|json)/gu, "\\.")}$`,
    "u",
  );

const servedPaths = appRoutes
  .filter((route) => route !== API_CATCH_ALL && route !== DOCS_ROUTE)
  .map(toPattern);

const isServed = (pathname: string) =>
  docs.has(pathname) ||
  pathname === "/sitemap.xml" ||
  pathname === REST_PREFIX ||
  servedPaths.some((pattern) => pattern.test(pathname)) ||
  files(path.join(WEB, "public"), "**/*.*").includes(pathname.slice(1));

const anchorsOf = (page: string) =>
  new Set([
    ...matches(page, /^#{2,}\s+(?<heading>.+)$/gmu).map(([heading = ""]) => headingId(heading)),
    ...matches(page, /id="(?<id>[^"]+)"/gu).flat(),
  ]);

const deadLink = (link: string) => {
  const [address = "", anchor] = link.split("#", 2);
  const pathname = address.split("?")[0]?.replace(/(?<=.)(?:\/|\.md)$/u, "") ?? "";

  if (!isServed(pathname === "" ? "/" : pathname)) {
    return "no such page or route";
  }

  const page = docs.get(pathname);

  return page === undefined || anchor === undefined || anchorsOf(page).has(anchor)
    ? null
    : `no #${anchor} on that page`;
};

const tableRows = (markdown: string) =>
  markdown
    .split("\n")
    .filter((line) => line.startsWith("| "))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
    .filter(([first = ""]) => !/^-+$/u.test(first));

const section = (markdown: string, heading: string) => {
  const [, body] = markdown.split(`\n${heading}\n`);
  assert.ok(body !== undefined, `no "${heading}" section`);

  return body.split(/\n#{2,3} /u)[0] ?? "";
};

const UNDOCUMENTED_ROUTES = new Map([
  ["/api/auth/[...all]", "better-auth's own routes, for the sign-in pages"],
  ["/api/health", "For uptime checks"],
  ["/api/markdown/[[...slug]]", "Reached through a page's .md URL, which is documented"],
  ["/api/og/[slug]", "Draws the pages' share images"],
  ["/api/orpc/[[...rest]]", "The dashboard's API, tied to its session cookie"],
  ["/api/search", "The docs' search box"],
]);

describe("the docs cover the public API", () => {
  test("every API route is documented, or says why not", () => {
    const allDocs = [...docs.values()].join("\n");

    const undocumented = appRoutes
      .filter((route) => route.startsWith("/api/") && route !== API_CATCH_ALL)
      .filter((route) => {
        const [base = ""] = route.split("/[");

        return !allDocs.includes(`https://www.loremllm.com${base}`);
      });

    assert.deepEqual(undocumented.toSorted(), [...UNDOCUMENTED_ROUTES.keys()].toSorted());
  });

  test("the chat page documents every request type and field", () => {
    const page = docsPage("/docs/endpoints/chat");

    const requestTypes = {
      chat: ChatRequestSchema,
      lorem: LoremRequestSchema.omit({ messages: true }),
      markdown: MarkdownRequestSchema,
    };

    assert.deepEqual(
      matches(page, /^### (?<type>.+)$/gmu)
        .flat()
        .toSorted(),
      Object.keys(requestTypes).toSorted(),
    );

    for (const [type, schema] of Object.entries(requestTypes)) {
      const documented = section(page, `### ${type}`);

      for (const field of Object.keys(schema.shape)) {
        assert.ok(documented.includes(`\`${field}\``), `"${type}" doesn't explain \`${field}\``);
      }
    }
  });

  test("the errors page lists exactly the types the API returns, with their status", () => {
    const documented = tableRows(docsPage("/docs/reference/errors"))
      .slice(1)
      .map(([type = "", status = ""]) => {
        const [id = ""] = matches(type, /<span id="(?<id>[^"]+)">`\k<id>`<\/span>/gu).flat();

        return `${id} ${status}`;
      });

    assert.deepEqual(
      documented.toSorted(),
      Object.entries(PROBLEM_TYPES)
        .map(([type, { status }]) => `${type} ${status}`)
        .toSorted(),
    );
  });

  test("the eve page lists the same failures in eve's casing", () => {
    const notInEve = new Map([
      ["conflict", "Nothing a turn does can clash"],
      ["not-found", "Only the REST API looks up versions, requests and keys"],
      ["request-too-large", "A collection's endpoint has no size limit of its own"],
      ["unauthorized", "A collection is asked without a key"],
      ["internal", "eve reports it as MOCK_RESPONSE_FAILED"],
      ["invalid-request", "eve refuses a bad message with a 400 before the turn starts"],
    ]);

    const documented = tableRows(section(docsPage("/docs/endpoints/eve"), "## Failures"))
      .slice(1)
      .map(([code = ""]) => code.replaceAll("`", ""));

    assert.deepEqual(
      documented.toSorted(),
      [
        "MOCK_RESPONSE_FAILED",
        ...Object.keys(PROBLEM_TYPES)
          .filter((type) => !notInEve.has(type))
          .map((type) => type.toUpperCase().replaceAll("-", "_")),
      ].toSorted(),
    );
  });

  test("the eve page's routes answer with the status it gives", async () => {
    const handler = createStaticEveHandler({
      generateSessionId: () => "ses-1",
      async *mockResponse() {
        yield await Promise.resolve({ text: "Hello", type: "text" });
      },
    });

    const statusOf = async (method: string, route: string) => {
      const response = await handler(
        new Request(`https://mock.test${route.replace(":id", "ses-1")}`, {
          body: method === "POST" ? JSON.stringify({ message: "Hi" }) : null,
          method,
        }),
      );

      return [`${method} ${route}`, response.status] as const;
    };

    const rows = tableRows(section(docsPage("/docs/endpoints/eve"), "## Routes")).slice(1);

    const [first = [], ...rest] = rows
      .map(([route = "", does = ""]) => ({ does, route }))
      .map(({ does, route }) => [
        ...(matches(route, /`(?<method>\w+) (?<route>[^`]+)`/gu)[0] ?? []),
        matches(does, /Returns `(?<status>\d+)`/gu).flat()[0] ?? "200",
      ]);

    const answers = [
      await statusOf(first[0] ?? "", first[1] ?? ""),
      ...(await Promise.all(
        rest.map(async ([method = "", route = ""]) => await statusOf(method, route)),
      )),
    ];

    assert.deepEqual(
      answers,
      [first, ...rest].map(([method, route, status]) => [`${method} ${route}`, Number(status)]),
    );
  });

  test("the limits page lists the headers a limit sends", () => {
    const documented = matches(
      docsPage("/docs/reference/limits"),
      /^\| `(?<header>[^`]+)`/gmu,
    ).flat();

    assert.deepEqual(documented, EXPOSED_LIMIT_HEADERS.toLowerCase().split(", "));
  });

  test("the rate limit is the one the service applies", () => {
    const limiter = read(REPO, "packages/service/src/rate-limit/rate-limit.ts");

    const [rule] = matches(
      limiter,
      /PROJECT_RATE_LIMIT = \{ max: (?<max>\d+), windowSeconds: (?<seconds>\d+) \}/gu,
    );

    assert.ok(rule, "PROJECT_RATE_LIMIT moved: point this test at it");

    assert.equal(rule[1], "60", "the copy says a minute");

    const stated = inCopy(/(?<max>\d+) (?:per minute|questions (?:a|in a) minute)/gu);

    assert.ok(stated.some(({ where }) => where === "/docs/reference/limits"));

    for (const { groups, where } of stated) {
      assert.equal(groups[0], rule[0], where);
    }
  });
});

const packageSource = (file: string) => read(REPO, `packages/loremllm/src/${file}`);

const firstColumn = (url: string, heading: string) =>
  tableRows(section(docsPage(url), heading))
    .slice(1)
    .map(([name = ""]) => name);

const codeNames = (cells: string[]) =>
  cells.flatMap((cell) => matches(cell, /`(?<name>[\w./-]+)/gu).flat()).toSorted();

const fieldsOf = (name: string, source = packageSource("types.ts")) => {
  const [, body = ""] = source.split(`export interface ${name} {`);

  return matches(body.split("\n}")[0] ?? "", /^ {2}(?<field>\w+)\??:/gmu)
    .flat()
    .toSorted();
};

const serviceSource = (file: string) => read(REPO, `packages/service/src/${file}`);

describe("the docs cover the hosted service", () => {
  test("the REST page lists every route", () => {
    const documented = firstColumn("/docs/reference/rest-api", "## Routes").map((cell) =>
      cell.replaceAll("`", ""),
    );

    assert.deepEqual(
      documented,
      REST_ROUTES.map(({ method, path: route }) => `${method} ${route}`),
    );
  });

  test("the hosting page lists every scope", () => {
    assert.deepEqual(codeNames(firstColumn("/docs/mocks/hosting", "## Keys")), [
      "keys",
      "mocks",
      "mocks",
      "requests",
    ]);

    for (const scope of API_KEY_SCOPES) {
      assert.ok(docsPage("/docs/mocks/hosting").includes(`| \`${scope}\``), scope);
    }
  });

  test("the limits page gives the limits the service applies", () => {
    const page = docsPage("/docs/reference/limits");

    const limits: [label: string, file: string, code: string][] = [
      ["Mocks, per project | 20 |", "mock/mock-store.ts", "MAX_MOCKS = 20;"],
      ["Scenarios, per mock | 100 |", "mock/definition.ts", "MAX_SCENARIOS = 100;"],
      ["Size of a mock | 256 KB", "mock/definition.ts", "MAX_DEFINITION_CHARS = 256 * 1024;"],
      [
        "Size of a request to a mock | 4 MB",
        "mock/mock-host.ts",
        "MAX_BODY_BYTES = 4 * 1024 * 1024;",
      ],
      ["Versions kept, per mock | 100 |", "mock/mock-store.ts", "KEPT_VERSIONS = 100;"],
      ["| 1,000, for up to 7 days", "mock/request-log.ts", "MAX_REQUESTS_PER_MOCK = 1000;"],
      ["for up to 7 days", "mock/request-log.ts", "RETENTION_MS = 7 * 24"],
      ["Conversations | 24 hours", "mock/conversation-store.ts", "CONVERSATION_MS = 24 *"],
      ["Keys, per project | 50 |", "api-key/api-key-store.ts", "MAX_KEYS = 50;"],
      ["Members, per project | 50 |", "auth/project-options.ts", "MAX_MEMBERS = 50;"],
      ["| 30 a day |", "auth/project-options.ts", "MAX_INVITATIONS_PER_DAY = 30;"],
      ["Projects, per person | 20 |", "auth/project-options.ts", "MAX_PROJECTS = 20;"],
    ];

    for (const [label, file, code] of limits) {
      assert.ok(page.replaceAll(/ +/gu, " ").includes(label), `the page doesn't say "${label}"`);
      assert.ok(serviceSource(file).includes(code), `${file} no longer has "${code}"`);
    }
  });
});

describe("the docs cover the loremllm package", () => {
  test("every condition, stream setting and mock option", () => {
    const documented = {
      MockOptions: codeNames(firstColumn("/docs/mocks", "## Mock options")),
      StreamSettings: codeNames(firstColumn("/docs/mocks/replies", "## Timing")),
      When: codeNames(firstColumn("/docs/mocks/scenarios", "## Conditions")),
    };

    for (const [name, fields] of Object.entries(documented)) {
      assert.deepEqual(fields, fieldsOf(name), name);
    }
  });

  test("every reply builder", () => {
    const [exported = ""] = packageSource("index.ts").split('} from "./builders.ts"');

    const builders = matches(exported, /(?<name>\w+),/gu)
      .flat()
      .filter((name) => name !== "defineMock");

    assert.deepEqual(
      codeNames(firstColumn("/docs/mocks/replies", "## Builders")),
      builders.toSorted(),
    );
  });

  test("every MCP option, condition and builder", () => {
    const page = "/docs/mocks/mcp";
    const types = "mcp/types.ts";

    assert.deepEqual(
      codeNames(firstColumn(page, "## Server options")),
      fieldsOf("McpDefinition", packageSource(types)),
    );
    assert.deepEqual(
      codeNames(firstColumn(page, "### Conditions")),
      fieldsOf("McpWhen", packageSource(types)),
    );

    const documented = codeNames(firstColumn(page, "### Results"));

    for (const [builder] of matches(
      packageSource("mcp/builders.ts"),
      /^export const (?<builder>\w+)/gmu,
    )) {
      assert.ok(documented.includes(builder ?? ""), `${page} doesn't list ${builder ?? ""}`);
    }
  });

  test("every header read and sent", () => {
    const engine = packageSource("engine.ts");
    const code = `${engine}${packageSource("request.ts")}`;

    assert.deepEqual(
      codeNames(firstColumn("/docs/mocks/endpoints", "## Request headers")),
      [...new Set(matches(code, /headers\["(?<header>loremllm-[a-z-]+)"\]/gu).flat())].toSorted(),
    );

    assert.deepEqual(
      codeNames(firstColumn("/docs/mocks/endpoints", "## Response headers")),
      [...new Set(matches(engine, /^ {2}"(?<header>loremllm-[a-z-]+)",$/gmu).flat())].toSorted(),
    );
  });

  test("every route and problem type", () => {
    const routes = firstColumn("/docs/mocks/endpoints", "## Routes").flatMap((cell) =>
      matches(cell, /`(?:GET |POST )(?<route>[^`]+)`/gu).flat(),
    );

    assert.deepEqual(
      routes.toSorted(),
      matches(packageSource("engine.ts"), /^ {2}"(?<route>\/(?:(?:v1|api)\/[^"]+|mcp))",$/gmu)
        .flat()
        .toSorted(),
    );

    const problems = tableRows(
      section(docsPage("/docs/mocks/endpoints"), "## When the mock itself can't answer"),
    )
      .slice(1)
      .map(([status = "", type = ""]) =>
        [...matches(type, /<span id="(?<id>[^"]+)">`\k<id>`<\/span>/gu).flat(), status]
          .join(" ")
          .replaceAll("`", ""),
      );

    assert.deepEqual(
      problems.toSorted(),
      matches(
        packageSource("problem.ts"),
        /"?(?<type>[a-z-]+)"?: \{[^}]*?status: (?<status>\d{3})/gu,
      )
        .map((groups) => groups.join(" "))
        .toSorted(),
    );
  });
});

const testSource = (file: string) => read(REPO, `packages/test/src/${file}`);

describe("the docs cover @loremllm/test", () => {
  test("every property, matcher and eval option", () => {
    const evals = "/docs/guides/evals";
    const page = "/docs/packages/test";
    const evalTypes = packageSource("eval.ts");

    const documented = [
      [page, "## What it gives you", fieldsOf("MockLLM", testSource("mock-llm.ts"))],
      [page, "## Options", fieldsOf("MockLLMOptions", testSource("mock-llm.ts"))],
      [page, "## Matchers", fieldsOf("LLMMatchers<R>", testSource("matchers.ts"))],
      [evals, "## Options", fieldsOf("EvalOptions<OUTPUT>", testSource("eval.ts"))],
      [evals, "## The report", fieldsOf("EvalReport", evalTypes)],
    ] as const;

    for (const [url, heading, fields] of documented) {
      assert.deepEqual(
        codeNames(firstColumn(url, heading)),
        fields.toSorted(),
        `${url} ${heading}`,
      );
    }
  });
});

const packageManifest = z.object({
  bin: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
  exports: z.record(z.string(), z.object({ import: z.string() })),
  name: z.string(),
});

const PUBLISHED_PACKAGES = new Map(
  files(
    REPO,
    "packages/{ai-sdk,anthropic,eve,loremllm,mcp,openai,record,test,transport}/package.json",
  ).map((file) => {
    const manifest = packageManifest.parse(JSON.parse(read(REPO, file)));

    return [manifest.name, { dir: path.dirname(path.join(REPO, file)), manifest }];
  }),
);

const publishedEntry = (specifier: string) => {
  const segments = specifier.split("/");
  const nameLength = specifier.startsWith("@") ? 2 : 1;
  const published = PUBLISHED_PACKAGES.get(segments.slice(0, nameLength).join("/"));

  const target =
    published?.manifest.exports[[".", ...segments.slice(nameLength)].join("/")]?.import;

  return published === undefined || target === undefined
    ? undefined
    : path.join(published.dir, target.replace("./dist/", "src/").replace(/\.js$/u, ".ts"));
};

const REAL_HOSTS = new Set(["loremllm.com", "www.loremllm.com"]);

describe("the public copy names only what exists", () => {
  test("addresses on loremllm.com are served", () => {
    const addresses = inCopy(
      /(?<![\w@.-])(?:https?:\/\/)?(?<host>(?:[a-z-]+\.)*loremllm\.com)(?<path>(?:\/(?:<[^>]+>|[^\s"'`<>()[\]\\|])*)?)/gu,
    );

    assert.ok(addresses.length > 0);

    for (const { groups, where } of addresses) {
      const [host = "", rawPath = ""] = groups;
      const link = rawPath.replace(/[.,:;]+$/u, "");

      assert.ok(REAL_HOSTS.has(host), `${where}: nothing is served at ${host}`);
      assert.equal(deadLink(link), null, `${where}: ${host}${link}`);
    }
  });

  test("links within the site resolve", () => {
    const links = inCopy(/(?:\]\(|href="|"href":")(?<link>\/[^)"]*)/gu);
    assert.ok(links.length > 0);

    for (const { groups, where } of links) {
      const [link = ""] = groups;
      assert.equal(deadLink(link), null, `${where}: ${link}`);
    }
  });

  test("packages and their entry points are published from this repo", () => {
    for (const { groups, where } of inCopy(/(?<specifier>@loremllm\/[a-z-]+(?:\/[a-z-]+)*)/gu)) {
      const [specifier = ""] = groups;
      assert.ok(publishedEntry(specifier) !== undefined, `${where}: ${specifier} doesn't exist`);
    }
  });

  test("code samples import names the packages export", async () => {
    const imports = inCopy(
      /import \{(?<names>[^}]+)\} from "(?<specifier>@loremllm\/[^"]+|loremllm(?:\/[^"]+)?)"/gu,
    );

    assert.ok(imports.length > 0);

    await Promise.all(
      imports.map(async ({ groups, where }) => {
        const [names = "", specifier = ""] = groups;
        const entry = publishedEntry(specifier);
        assert.ok(entry !== undefined, `${where}: ${specifier} doesn't exist`);
        const exported = z.looseObject({}).parse({ ...(await import(entry)) });

        for (const name of names.split(",").map((part) => part.trim())) {
          assert.ok(
            name === "" || name in exported,
            `${where}: ${specifier} has no export ${name}`,
          );
        }
      }),
    );
  });

  test("no command line is promised while no package ships one", () => {
    const shipsCli = [...PUBLISHED_PACKAGES.values()].some(
      ({ manifest }) => manifest.bin !== undefined,
    );

    const promised = inCopy(
      /(?<promise>(?:npx|dlx|install|add)(?:\s+-\S+)*\s+loremllm\b|from "loremllm")/gu,
    ).map(({ groups, where }) => `${where}: ${groups[0]}`);

    assert.ok(shipsCli || promised.length === 0, promised.join("\n"));
  });

  test("example requests to /api/chat are ones it accepts", () => {
    const bodies = inCopy(/\/api\/chat \\\n(?:[^\n]*\\\n)*\s*-d '(?<body>[^']+)'/gu);
    assert.ok(bodies.length > 0);

    for (const { groups, where } of bodies) {
      const body = z.json().parse(JSON.parse(groups[0] ?? ""));
      assert.doesNotThrow(() => parseRequestPayload(body), where);
    }
  });
});
