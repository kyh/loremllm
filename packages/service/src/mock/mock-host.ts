import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { mock, mockVersion } from "@repo/db/drizzle-schema";
import { organization } from "@repo/db/drizzle-schema-auth";
import { ORPCError } from "@orpc/server";
import type { Mock, RequestLog } from "loremllm";
import { createMockEngine, MockProblemError, parseMock } from "loremllm";

import { permissionsOfScopes } from "../access/permissions.ts";
import { authenticateApiKey } from "../api-key/api-key-store.ts";
import { enforceProjectRateLimit } from "../rate-limit/rate-limit.ts";
import {
  createConversationStore,
  createHostedEveStore,
  pruneConversations,
} from "./conversation-store.ts";
import { createGuard } from "./guard.ts";
import { embedHosted } from "./hosted-embed.ts";
import { createLru } from "./lru.ts";
import { pruneRequests, saveRequest } from "./request-log.ts";

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_ANSWER_MS = 120_000;
const MAX_PLACEHOLDER_CHARS = 1024 * 1024;
const PRUNE_ONE_IN = 20;

const parsedMocks = createLru<Mock>(200);

// WARNING: these name the caller or our own infrastructure. A mock's owner must see neither.
const HIDDEN_HEADERS =
  /^(?:cf-|forwarded$|proxy-|via$|x-forwarded-|x-invocation-|x-matched-|x-middleware-|x-real-ip$|x-vercel-)/iu;

interface MockAddress {
  project: string;
  /** The mock's slug, or `slug@version`. */
  mock: string;
  /** What follows the mock's own address, from its first slash. */
  path: string;
}

const readVersion = (value: string) => {
  const version = Number(value);

  if (!Number.isInteger(version) || version < 1) {
    throw new ORPCError("BAD_REQUEST", { message: `"${value}" isn't a version number.` });
  }

  return version;
};

const findMock = async (address: MockAddress, headers: Headers) => {
  const [slug = "", inAddress] = address.mock.split("@", 2);
  const asked = inAddress ?? headers.get("loremllm-version");
  const pinned = asked === null ? undefined : readVersion(asked);

  const [found] = await db
    .select({
      definition: mockVersion.definition,
      id: mock.id,
      organizationId: mock.organizationId,
      version: sql<number>`coalesce(${pinned ?? null}, ${mock.latestVersion})`,
      visibility: mock.visibility,
    })
    .from(mock)
    .innerJoin(organization, eq(organization.id, mock.organizationId))
    .leftJoin(
      mockVersion,
      and(
        eq(mockVersion.mockId, mock.id),
        eq(mockVersion.version, sql`coalesce(${pinned ?? null}, ${mock.latestVersion})`),
      ),
    )
    .where(and(eq(organization.slug, address.project), eq(mock.slug, slug)));

  if (found === undefined) {
    throw new ORPCError("NOT_FOUND", {
      data: { missing: "mock" },
      message: `No mock is served at /m/${address.project}/${slug}.`,
    });
  }

  return { ...found, slug };
};

type FoundMock = Awaited<ReturnType<typeof findMock>>;

const checkAccess = async (found: FoundMock, headers: Headers) => {
  if (found.visibility === "public") {
    return;
  }

  const principal = await authenticateApiKey(db, headers);

  if (principal === undefined) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "This mock is private. Send a key of its project.",
    });
  }

  if (
    principal.organizationId !== found.organizationId ||
    !permissionsOfScopes(principal.scopes).has("mocks:call")
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        principal.organizationId === found.organizationId
          ? "This key needs the mocks:call scope."
          : "This key belongs to another project.",
    });
  }
};

const definitionOf = (found: FoundMock) => {
  if (found.definition === null) {
    throw new ORPCError("NOT_FOUND", {
      data: { missing: "mock" },
      message: `${found.slug} has no version ${found.version}.`,
    });
  }

  const key = `${found.id}@${found.version}`;
  const parsed = parsedMocks.get(key) ?? parseMock(found.definition);
  parsedMocks.set(key, parsed);

  return parsed;
};

const readBody = async (request: Request) => {
  if (request.body === null) {
    return null;
  }

  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of request.body) {
    size += chunk.byteLength;

    if (size > MAX_BODY_BYTES) {
      throw new ORPCError("PAYLOAD_TOO_LARGE", {
        message: `A request can be at most ${MAX_BODY_BYTES / 1024 / 1024} MB.`,
      });
    }

    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
};

/** The request as the engine gets it: at the mock's root, without what names its caller. */
const toEngineRequest = async (request: Request, path: string) => {
  const headers = new Headers([...request.headers].filter(([name]) => !HIDDEN_HEADERS.test(name)));

  const { search } = new URL(request.url);

  return new Request(new URL(`${path}${search}`, "http://mock.internal"), {
    body: await readBody(request),
    headers,
    method: request.method,
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(MAX_ANSWER_MS)]),
  });
};

const hideFailure = async <RESULT>(run: () => Promise<RESULT>) => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ORPCError || error instanceof MockProblemError) {
      throw error;
    }

    console.error("A hosted mock's storage failed:", error);
    throw new MockProblemError("internal", "Something broke on our side. Try again in a minute.");
  }
};

/** Conversations whose failures never show a caller the query behind them. */
const createStores = (mockId: string) => {
  const store = createConversationStore(db, mockId);
  const sessions = createHostedEveStore(db, mockId);

  return {
    eveSessionStore: {
      get: async (id) => await hideFailure(async () => await sessions.get(id)),
      set: async (id, record) => await hideFailure(async () => await sessions.set(id, record)),
    } satisfies typeof sessions,
    store: {
      count: async (id, key) => await hideFailure(async () => await store.count(id, key)),
      get: async (id, key) => await hideFailure(async () => await store.get(id, key)),
      reset: async (id) => {
        await hideFailure(async () => {
          await store.reset(id);
        });
      },
      set: async (id, key, value) => {
        await hideFailure(async () => {
          await store.set(id, key, value);
        });
      },
    } satisfies typeof store,
  };
};

const SCRIPTED_FAULT = "The mock closed the connection, as its reply says to.";

const isScriptedFault = (error: unknown) =>
  error instanceof Error && error.message === SCRIPTED_FAULT;

/** A body that breaks off at once, which is how a scripted fault looks before anything was sent. */
const brokenResponse = () =>
  new Response(
    new ReadableStream({
      start: (controller) => {
        controller.error(new Error(SCRIPTED_FAULT));
      },
    }),
  );

const preflight = createMockEngine({ scenarios: [], slug: "preflight" });

/**
 * Answers a request to a hosted mock. Refusals are ORPCErrors, as they are everywhere in the
 * service; what the mock itself can't answer comes back as the engine's own problem response.
 * `defer` runs work that must not hold the answer up.
 */
export const answerMockRequest = async (
  request: Request,
  address: MockAddress,
  defer: (task: () => Promise<void>) => void,
) => {
  if (request.method === "OPTIONS") {
    return await preflight.handle(request);
  }

  const found = await findMock(address, request.headers);
  await checkAccess(found, request.headers);
  await enforceProjectRateLimit(db, found.organizationId);
  const definition = definitionOf(found);
  const engineRequest = await toEngineRequest(request, address.path);

  const save = async (log: RequestLog) => {
    await saveRequest(db, { log, mockId: found.id, version: found.version });

    if (Math.random() * PRUNE_ONE_IN < 1) {
      await pruneRequests(db, found.id);
      await pruneConversations(db, found.id);
    }
  };

  const engine = createMockEngine(definition, {
    ...createStores(found.id),
    embed: embedHosted,
    guard: createGuard(),
    maxPlaceholderChars: MAX_PLACEHOLDER_CHARS,
    onRequest: (log) => {
      defer(async () => {
        await save(log);
      });
    },
  });

  let response: Response;

  try {
    response = await engine.handle(engineRequest);
  } catch (error) {
    if (!engineRequest.signal.aborted && !isScriptedFault(error)) {
      console.error("A hosted mock failed:", error);
    }

    response = brokenResponse();
  }

  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store, no-transform");
  headers.set("loremllm-version", String(found.version));
  headers.append("access-control-expose-headers", "loremllm-version");

  return new Response(response.body, { headers, status: response.status });
};
