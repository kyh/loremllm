import { ORPCError } from "@orpc/server";
import { MockProblemError } from "loremllm";

import { can, os, requireProject } from "../orpc.ts";
import { enforceProjectRateLimit } from "../rate-limit/rate-limit.ts";
import { resetConversations } from "./conversation-store.ts";
import {
  createMock,
  deleteMock,
  findProjectMock,
  listMocks,
  listVersions,
  readMock,
  replaceMock,
  restoreVersion,
  updateMock,
} from "./mock-store.ts";
import { testDefinition } from "./mock-test.ts";
import { listRequests, readRequest } from "./request-log.ts";

const scoped = os.mock.use(requireProject);

const done = { success: true } as const;

export const mockRouter = {
  byId: scoped.byId
    .use(can("mocks:read"))
    .handler(async ({ context, input }) => await readMock(context, input.mock)),

  create: scoped.create
    .use(can("mocks:write"))
    .handler(async ({ context, input }) => await createMock(context, input)),

  delete: scoped.delete.use(can("mocks:write")).handler(async ({ context, input }) => {
    await deleteMock(context, input.mock);

    return done;
  }),

  list: scoped.list.use(can("mocks:read")).handler(async ({ context }) => await listMocks(context)),

  replace: scoped.replace
    .use(can("mocks:write"))
    .handler(
      async ({ context, input: { mock: slug, ...input } }) =>
        await replaceMock(context, { ...input, slug }),
    ),

  request: scoped.request.use(can("requests:read")).handler(async ({ context, input }) => {
    const { id: mockId } = await findProjectMock(context, input.mock);
    const found = await readRequest(context.db, mockId, input.id);

    if (found === undefined) {
      throw new ORPCError("NOT_FOUND", { message: `${input.mock} has no request ${input.id}.` });
    }

    return found;
  }),

  requests: scoped.requests
    .use(can("requests:read"))
    .handler(async ({ context, input: { mock: slug, ...filters } }) => {
      const { id: mockId } = await findProjectMock(context, slug);

      return await listRequests(context.db, mockId, filters);
    }),

  resetConversations: scoped.resetConversations
    .use(can("mocks:write"))
    .handler(async ({ context, input }) => {
      const { id: mockId } = await findProjectMock(context, input.mock);
      await resetConversations(context.db, mockId, input.conversation);

      return done;
    }),

  restore: scoped.restore
    .use(can("mocks:write"))
    .handler(
      async ({ context, input }) => await restoreVersion(context, input.mock, input.version),
    ),

  /** Answers one prompt from a definition that isn't saved, so nothing is stored or counted as traffic. */
  test: scoped.test.use(can("mocks:read")).handler(async ({ context, input }) => {
    await enforceProjectRateLimit(context.db, context.organizationId);

    try {
      return await testDefinition(input);
    } catch (error) {
      if (error instanceof MockProblemError) {
        throw new ORPCError("BAD_REQUEST", { message: error.message });
      }

      throw error;
    }
  }),

  update: scoped.update
    .use(can("mocks:write"))
    .handler(
      async ({ context, input: { mock: slug, ...input } }) =>
        await updateMock(context, { ...input, slug }),
    ),

  versions: scoped.versions
    .use(can("mocks:read"))
    .handler(async ({ context, input }) => await listVersions(context, input.mock)),
};
