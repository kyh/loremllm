import type { mock, mockRequest, mockVersion } from "@repo/db/drizzle-schema";
import { type } from "@orpc/contract";

import { organizationBase } from "../base.ts";
import {
  createMockInput,
  listRequestsInput,
  mockInput,
  mockVersionInput,
  replaceMockInput,
  requestInput,
  resetConversationsInput,
  testMockInput,
  updateMockInput,
} from "./mock-schema.ts";

type Definition = typeof mockVersion.$inferSelect.definition;

interface MockSummary extends Pick<
  typeof mock.$inferSelect,
  "createdAt" | "managedBy" | "slug" | "updatedAt" | "visibility"
> {
  /** Where the mock answers, below the site's origin. */
  path: string;
  version: number;
}

interface MockDetail extends MockSummary {
  /** The mock as JSON, which `replace` takes back. */
  definition: Definition;
}

type MockVersion = Pick<typeof mockVersion.$inferSelect, "createdAt" | "version">;

type RequestSummary = Pick<
  typeof mockRequest.$inferSelect,
  | "at"
  | "conversationId"
  | "durationMs"
  | "endpoint"
  | "id"
  | "prompt"
  | "result"
  | "scenario"
  | "status"
  | "version"
>;

interface RequestPage {
  /** Pass as `before` for the next page. Null on the last one. */
  next: string | null;
  requests: RequestSummary[];
}

type RequestLog = typeof mockRequest.$inferSelect.log;

interface RequestDetail extends RequestSummary {
  log: RequestLog;
}

interface Success {
  readonly success: true;
}

export const mockContract = {
  byId: organizationBase.input(mockInput).output(type<MockDetail>()),
  create: organizationBase.input(createMockInput).output(type<MockDetail>()),
  delete: organizationBase.input(mockInput).output(type<Success>()),
  list: organizationBase.output(type<MockSummary[]>()),
  replace: organizationBase.input(replaceMockInput).output(type<MockDetail>()),
  request: organizationBase.input(requestInput).output(type<RequestDetail>()),
  requests: organizationBase.input(listRequestsInput).output(type<RequestPage>()),
  resetConversations: organizationBase.input(resetConversationsInput).output(type<Success>()),
  restore: organizationBase.input(mockVersionInput).output(type<MockDetail>()),
  test: organizationBase.input(testMockInput).output(type<RequestLog>()),
  update: organizationBase.input(updateMockInput).output(type<MockDetail>()),
  versions: organizationBase.input(mockInput).output(type<MockVersion[]>()),
};
