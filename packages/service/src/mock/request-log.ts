import { ORPCError } from "@orpc/server";
import type { SQL } from "@repo/db";
import { and, desc, eq, gte, isNull, lt, notInArray, or, sql } from "@repo/db";
import type { Db } from "@repo/db/drizzle-client";
import { mockRequest } from "@repo/db/drizzle-schema";
import type { RequestLog } from "loremllm";
import { z } from "zod";

/** How long the inspector keeps a request. The docs and the privacy policy say so too. */
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export const MAX_REQUESTS_PER_MOCK = 1000;

const MAX_LOG_CHARS = 64 * 1024;
const MAX_PROMPT_CHARS = 2000;

const jsonValue = z.json();

const jsonObject = z.record(z.string(), jsonValue);

type Json = z.infer<typeof jsonValue>;

const isText = (value: Json): value is string => z.string().safeParse(value).success;

const isObject = (value: Json): value is z.infer<typeof jsonObject> =>
  jsonObject.safeParse(value).success;

const trim: (value: Json, max: number) => Json = (value, max) => {
  const half = Math.floor(max / 2);

  if (isText(value)) {
    return value.length <= max * 20
      ? value
      : `${value.slice(0, half * 20)}… ${value.length - half * 40} characters left out …${value.slice(-half * 20)}`;
  }

  if (Array.isArray(value)) {
    const kept = value.length <= max ? value : [...value.slice(0, half), ...value.slice(-half)];

    return kept.map((item) => trim(item, max));
  }

  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, max)
        .map(([key, item]) => [key.slice(0, 200), trim(item, max)]),
    );
  }

  return value;
};

const asStored = (log: RequestLog) => {
  const written = JSON.stringify(log);

  return jsonObject.parse(JSON.parse(written));
};

/** A log as stored: whole when it's small, else trimmed harder and harder until it fits. */
export const fitLog = (log: RequestLog) => {
  const whole = asStored(log);

  if (JSON.stringify(whole).length <= MAX_LOG_CHARS) {
    return whole;
  }

  for (const max of [200, 50, 10]) {
    const trimmed = jsonObject.parse({ ...jsonObject.parse(trim(whole, max)), trimmed: true });

    if (JSON.stringify(trimmed).length <= MAX_LOG_CHARS) {
      return trimmed;
    }
  }

  const {
    at = null,
    error = null,
    id = null,
    result = null,
    scenario = null,
    status = null,
  } = whole;

  return {
    at,
    chunks: [],
    error,
    id,
    parts: [],
    result,
    scenario,
    status,
    trace: [],
    trimmed: true,
  } satisfies z.infer<typeof jsonObject>;
};

const promptOf = ({ mcp, request }: RequestLog) => {
  if (mcp === undefined) {
    return request.lastUserMessage;
  }

  return Object.keys(mcp.arguments).length === 0
    ? mcp.name
    : `${mcp.name} ${JSON.stringify(mcp.arguments)}`;
};

interface AnsweredRequest {
  durationMs: number;
  log: RequestLog;
  mockId: string;
  version: number;
}

export const saveRequest = async (
  db: Db,
  { durationMs, log, mockId, version }: AnsweredRequest,
) => {
  await db.insert(mockRequest).values({
    at: new Date(log.at),
    conversationId: log.request.conversationId.slice(0, MAX_PROMPT_CHARS),
    durationMs,
    endpoint: log.request.endpoint,
    id: log.id,
    log: fitLog(log),
    mockId,
    prompt: promptOf(log).slice(0, MAX_PROMPT_CHARS),
    result: log.result,
    scenario: log.scenario,
    status: log.status,
    version,
  });
};

/** Deletes what is past its retention in every mock, and what one mock holds beyond its share. */
export const pruneRequests = async (db: Db, mockId: string) => {
  await db.delete(mockRequest).where(lt(mockRequest.at, new Date(Date.now() - RETENTION_MS)));

  const kept = db
    .select({ id: mockRequest.id })
    .from(mockRequest)
    .where(eq(mockRequest.mockId, mockId))
    .orderBy(desc(mockRequest.at))
    .limit(MAX_REQUESTS_PER_MOCK);

  await db
    .delete(mockRequest)
    .where(and(eq(mockRequest.mockId, mockId), notInArray(mockRequest.id, kept)));
};

type Row = typeof mockRequest.$inferSelect;

const requestSummary = (row: Omit<Row, "log" | "mockId">) => ({
  at: row.at,
  conversationId: row.conversationId,
  durationMs: row.durationMs,
  endpoint: row.endpoint,
  id: row.id,
  prompt: row.prompt,
  result: row.result,
  scenario: row.scenario,
  status: row.status,
  version: row.version,
});

export interface RequestFilters {
  before?: string | undefined;
  conversation?: string | undefined;
  limit: number;
  prompt?: string | undefined;
  scenario?: string | undefined;
  since?: Date | undefined;
  status?: number | undefined;
  unmatched?: boolean | undefined;
}

const CURSOR = /^(?<at>\d{1,15})_(?<id>\w+)$/u;

const olderThan = (before: string) => {
  const { at, id } = CURSOR.exec(before)?.groups ?? {};

  if (at === undefined || id === undefined) {
    throw new ORPCError("BAD_REQUEST", { message: "`before` isn't a cursor this API gave out." });
  }

  const time = new Date(Number(at));

  return or(lt(mockRequest.at, time), and(eq(mockRequest.at, time), lt(mockRequest.id, id)));
};

const whenGiven = <VALUE>(value: VALUE | undefined, toCondition: (given: VALUE) => SQL) =>
  value === undefined ? undefined : toCondition(value);

/** A mock's requests, newest first, a page at a time. */
export const listRequests = async (db: Db, mockId: string, filters: RequestFilters) => {
  const rows = await db
    .select({
      at: mockRequest.at,
      conversationId: mockRequest.conversationId,
      durationMs: mockRequest.durationMs,
      endpoint: mockRequest.endpoint,
      id: mockRequest.id,
      prompt: mockRequest.prompt,
      result: mockRequest.result,
      scenario: mockRequest.scenario,
      status: mockRequest.status,
      version: mockRequest.version,
    })
    .from(mockRequest)
    .where(
      and(
        eq(mockRequest.mockId, mockId),
        gte(mockRequest.at, new Date(Date.now() - RETENTION_MS)),
        filters.before === undefined ? undefined : olderThan(filters.before),
        whenGiven(filters.since, (since) => gte(mockRequest.at, since)),
        whenGiven(filters.conversation, (id) => eq(mockRequest.conversationId, id)),
        whenGiven(filters.scenario, (scenario) => eq(mockRequest.scenario, scenario)),
        whenGiven(filters.status, (status) => eq(mockRequest.status, status)),
        whenGiven(
          filters.prompt,
          (text) => sql`instr(lower(${mockRequest.prompt}), lower(${text}))`,
        ),
        filters.unmatched === true ? isNull(mockRequest.scenario) : undefined,
      ),
    )
    .orderBy(desc(mockRequest.at), desc(mockRequest.id))
    .limit(filters.limit + 1);

  const requests = rows.slice(0, filters.limit).map(requestSummary);
  const last = requests.at(-1);

  return {
    next: rows.length > filters.limit && last ? `${last.at.getTime()}_${last.id}` : null,
    requests,
  };
};

export const readRequest = async (db: Db, mockId: string, id: string) => {
  const row = await db.query.mockRequest.findFirst({
    where: { at: { gte: new Date(Date.now() - RETENTION_MS) }, id, mockId },
  });

  return row === undefined ? undefined : { ...requestSummary(row), log: row.log };
};
