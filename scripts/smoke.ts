import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { styleText } from "node:util";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractClient } from "@repo/contract";
import { z } from "zod";

import { describeResponse, SEEDED_EMAIL, signIn } from "./app-session.ts";
import { appUrl } from "./env.ts";
import { runLoremllm } from "./loremllm-cli.ts";

const BASE_URL = appUrl().replace(/\/$/u, "");

const deadline = () => AbortSignal.timeout(15_000);

const BOOT_BUDGET_MS = 90_000;

class SmokeError extends Error {
  override name = "SmokeError";
}

const fail: (message: string) => never = (message) => {
  throw new SmokeError(message);
};

const url = (pathname: string) => `${BASE_URL}${pathname}`;

const BROWSER_HEADERS = { origin: BASE_URL };

let cookie = "";

const link = new RPCLink({
  fetch: async (request, init) => await fetch(request, { ...init, signal: deadline() }),
  headers: () => (cookie ? { cookie } : {}),
  origin: BASE_URL,
  url: "/api/orpc",
});

const client: ContractClient = createORPCClient(link);

const probeHealth = async () => {
  try {
    const response = await fetch(url("/api/health"), { signal: deadline() });

    const body = z
      .object({ status: z.string().optional() })
      .catch({})
      .parse(await response.json());

    return response.ok && body.status === "ok"
      ? null
      : `HTTP ${response.status} ${JSON.stringify(body)}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const pollHealth: (startedAt: number, attempts: number, lastSeen: string) => Promise<void> = async (
  startedAt,
  attempts,
  lastSeen,
) => {
  if (performance.now() - startedAt >= BOOT_BUDGET_MS) {
    fail(
      `server never became healthy at ${BASE_URL} within ${BOOT_BUDGET_MS / 1000}s ` +
        `(${attempts} attempts) — last saw: ${lastSeen}`,
    );
  }

  const seen = await probeHealth();

  if (seen === null) {
    return;
  }

  await sleep(250);
  await pollHealth(startedAt, attempts + 1, seen);
};

const waitForServer = async () => {
  await pollHealth(performance.now(), 0, "no response at all");
};

const SECURITY_HEADERS = {
  "content-security-policy": "frame-ancestors 'none'",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

const assertSecurityHeaders = (path: string, response: Response) => {
  for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
    const sent = response.headers.get(name);

    if (sent !== expected) {
      fail(`${path} sent ${name}: ${sent ?? "<none>"}, not ${expected}`);
    }
  }
};

const step = async <T>(label: string, run: () => Promise<T>) => {
  const startedAt = performance.now();
  let result: T;

  try {
    result = await run();
  } catch (error) {
    if (error instanceof SmokeError) {
      throw error;
    }

    return fail(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }

  const elapsed = styleText("dim", `${Math.round(performance.now() - startedAt)}ms`);
  console.log(`  ${styleText("green", "✓")} ${label} ${elapsed}`);

  return result;
};

const main = async () => {
  console.log(`\n  Smoke test → ${BASE_URL}\n`);

  await step("server is live (/api/health)", waitForServer);
  await step("the home page carries the security headers", async () => {
    const response = await fetch(url("/"), { signal: deadline() });

    if (response.status !== 200) {
      fail(`/ answered ${await describeResponse(response)}`);
    }

    assertSecurityHeaders("/", response);
  });

  await step("docs search finds a page (/api/search)", async () => {
    const response = await fetch(url("/api/search?query=stream"), { signal: deadline() });

    if (response.status !== 200) {
      fail(`/api/search answered ${await describeResponse(response)}`);
    }

    const results = z.array(z.object({ url: z.string() })).parse(await response.json());

    if (!results.some((result) => result.url.startsWith("/docs/"))) {
      fail("/api/search?query=stream returned no docs page");
    }
  });

  await step(`signed in as ${SEEDED_EMAIL}`, async () => {
    cookie = await signIn(BASE_URL);
  });

  await step("read the seeded Demo collection", async () => {
    const collections = await client.collection.list();
    const seeded = collections.find((collection) => collection.publicId === "demo");

    if (!seeded) {
      fail("no collection with publicId demo — run pnpm db:seed");
    }
  });

  const created = await step("created a collection", async () => {
    const name = `smoke-${Date.now()}`;
    const collection = await client.collection.create({ name });

    if (collection.name !== name) {
      fail("collection.create did not return the created row");
    }

    return collection;
  });

  await step("renamed it, and the change persisted", async () => {
    const name = `${created.name}-renamed`;

    await client.collection.update({ collectionId: created.id, name });

    const persisted = await client.collection.byId({ collectionId: created.id });

    if (persisted.name !== name) {
      fail("collection.update did not persist the name");
    }
  });

  await step("deleted it", async () => {
    await client.collection.delete({ collectionId: created.id });

    const collections = await client.collection.list();

    if (collections.some((collection) => collection.id === created.id)) {
      fail("collection.delete left the row behind");
    }
  });

  const slug = `smoke-${Date.now()}`;

  const { id: keyId, key } = await step(
    "created a project key",
    async () =>
      await client.apiKey.create({
        name: slug,
        scopes: ["mocks:call", "mocks:write", "requests:read"],
      }),
  );

  const authorized = { authorization: `Bearer ${key}`, "content-type": "application/json" };

  const { path: mockPath } = await step("created a hosted mock (/api/v1/mocks)", async () => {
    const response = await fetch(url("/api/v1/mocks"), {
      body: JSON.stringify({
        mcp: { tools: { smoke: { scenarios: [{ reply: { text: "Tool", type: "text" } }] } } },
        scenarios: [{ reply: { text: "Smoke", type: "text" } }],
        slug,
      }),
      headers: authorized,
      method: "POST",
      signal: deadline(),
    });

    if (response.status !== 201) {
      fail(`/api/v1/mocks answered ${await describeResponse(response)}`);
    }

    return z.object({ path: z.string() }).parse(await response.json());
  });

  const ask = async (headers: Record<string, string>) =>
    await fetch(url(`${mockPath}/v1/chat/completions`), {
      body: JSON.stringify({ messages: [{ content: "Hi", role: "user" }], model: "gpt-5" }),
      headers,
      method: "POST",
      signal: deadline(),
    });

  await step("the mock answers its key, and nobody else", async () => {
    const answered = await ask(authorized);
    const text = await answered.text();

    if (answered.status !== 200 || !text.includes("Smoke")) {
      fail(`${mockPath} answered HTTP ${answered.status} ${text}`);
    }

    const refused = await ask({ "content-type": "application/json" });

    if (refused.status !== 401) {
      fail(`${mockPath} answered ${await describeResponse(refused)} without a key`);
    }
  });

  await step("the mock answers as an MCP server", async () => {
    const answered = await fetch(url(`${mockPath}/mcp`), {
      body: JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: {}, name: "smoke" },
      }),
      headers: { ...authorized, accept: "application/json, text/event-stream" },
      method: "POST",
      signal: deadline(),
    });

    const body = await answered.text();

    if (answered.status !== 200 || !body.includes("Tool")) {
      fail(`${mockPath}/mcp answered HTTP ${answered.status} ${body}`);
    }
  });

  await step("the command line pushes, pulls and reads the log", async () => {
    await using folder = await mkdtempDisposable(nodePath.join(tmpdir(), "loremllm-smoke-"));

    const loremllm = (...args: string[]) =>
      runLoremllm(args, {
        cwd: folder.path,
        env: { LOREMLLM_API_URL: BASE_URL, LOREMLLM_KEY: key },
      });

    const pulled = loremllm("pull", slug);
    const pushed = loremllm("push", "--force");
    const logged = loremllm("logs", slug, "--no-follow");

    if (!pushed.includes(mockPath) || !pushed.includes("unchanged")) {
      fail(`pull then push printed ${pulled}${pushed}`);
    }

    if (!/200 .*"Hi"/u.test(logged)) {
      fail(`logs printed ${logged}`);
    }
  });

  await step("deleted the mock and revoked the key", async () => {
    await client.mock.delete({ mock: slug });
    await client.apiKey.revoke({ id: keyId });

    const response = await fetch(url("/api/v1/mocks"), { headers: authorized, signal: deadline() });

    if (response.status !== 401) {
      fail(`a revoked key got ${await describeResponse(response)}`);
    }
  });

  await step("the authenticated dashboard renders", async () => {
    const response = await fetch(url("/dashboard"), {
      headers: { ...BROWSER_HEADERS, cookie },
      redirect: "manual",
      signal: deadline(),
    });

    if (response.status !== 200) {
      fail(`/dashboard answered ${await describeResponse(response)}, not the signed-in page`);
    }

    assertSecurityHeaders("/dashboard", response);
  });

  console.log(`\n  ${styleText("green", "Smoke test passed.")}\n`);
};

const run = async () => {
  try {
    await main();
  } catch (error) {
    console.error(
      `\n  ${styleText("red", "✗ Smoke test failed:")} ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
};

void run();
