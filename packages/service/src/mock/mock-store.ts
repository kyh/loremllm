import { ORPCError } from "@orpc/server";
import { and, desc, eq, lt } from "@repo/db";
import { mock, mockVersion } from "@repo/db/drizzle-schema";

import type { ORPCContext } from "../orpc.ts";
import type { Definition } from "./definition.ts";
import { readDefinition } from "./definition.ts";

export const MAX_MOCKS = 20;

const KEPT_VERSIONS = 100;

interface ProjectContext extends Pick<ORPCContext, "db" | "apiKey"> {
  organizationId: string;
}

type Transaction = Parameters<Parameters<ORPCContext["db"]["transaction"]>[0]>[0];

type MockRow = typeof mock.$inferSelect;

type ManagedBy = MockRow["managedBy"];

type Json = Parameters<typeof readDefinition>[0];

const notFound = (slug: string) =>
  new ORPCError("NOT_FOUND", {
    data: { missing: "mock" },
    message: `This project has no mock named ${slug}.`,
  });

export const projectSlugOf = async ({ db, organizationId }: ProjectContext) => {
  const organization = await db.query.organization.findFirst({
    columns: { slug: true },
    where: { id: organizationId },
  });

  return organization?.slug ?? "";
};

export const mockSummary = (row: MockRow, project: string) => ({
  createdAt: row.createdAt,
  managedBy: row.managedBy,
  path: `/m/${project}/${row.slug}`,
  slug: row.slug,
  updatedAt: row.updatedAt,
  version: row.latestVersion,
  visibility: row.visibility,
});

const mockDetail = (row: MockRow, project: string, definition: Definition) => ({
  ...mockSummary(row, project),
  definition: { ...definition, visibility: row.visibility },
});

/** The project's mock, or NOT_FOUND, which another project's is too. */
export const findProjectMock = async (
  {
    db,
    organizationId,
  }: Pick<ProjectContext, "organizationId"> & {
    db: Pick<ProjectContext["db"], "query">;
  },
  slug: string,
) => {
  const found = await db.query.mock.findFirst({ where: { organizationId, slug } });

  if (found === undefined) {
    throw notFound(slug);
  }

  return found;
};

const definitionAt = async (
  db: Pick<ProjectContext["db"], "query">,
  row: MockRow,
  version: number,
) => {
  const found = await db.query.mockVersion.findFirst({ where: { mockId: row.id, version } });

  if (found === undefined) {
    throw new ORPCError("NOT_FOUND", { message: `${row.slug} has no version ${version}.` });
  }

  return found.definition;
};

export const readMock = async (context: ProjectContext, slug: string) => {
  const row = await findProjectMock(context, slug);

  return mockDetail(
    row,
    await projectSlugOf(context),
    await definitionAt(context.db, row, row.latestVersion),
  );
};

/** A config file is the only place a mock it manages is edited, or the next push would undo the edit. */
const refuseManaged = (context: ProjectContext, row: MockRow, managedBy: ManagedBy | undefined) => {
  if (context.apiKey === undefined && row.managedBy === "config" && managedBy !== "dashboard") {
    throw new ORPCError("CONFLICT", {
      message: `${row.slug} is managed by a config file. Edit it there, or take it over in the dashboard first.`,
    });
  }
};

const insertMock = async (
  tx: Transaction,
  { organizationId }: ProjectContext,
  { definition, mock: parsed, visibility }: ReturnType<typeof readDefinition>,
  managedBy: ManagedBy,
) => {
  if ((await tx.$count(mock, eq(mock.organizationId, organizationId))) >= MAX_MOCKS) {
    throw new ORPCError("CONFLICT", {
      message: `A project can have ${MAX_MOCKS} mocks. Delete one you no longer use.`,
    });
  }

  const [row] = await tx
    .insert(mock)
    .values({ managedBy, organizationId, slug: parsed.slug, visibility: visibility ?? "private" })
    .returning();

  if (row === undefined) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "The mock was not saved." });
  }

  await tx.insert(mockVersion).values({ definition, mockId: row.id, version: 1 });

  return row;
};

const publish = async (
  tx: Transaction,
  row: MockRow,
  definition: Definition,
  fields: Partial<Pick<MockRow, "managedBy" | "visibility">>,
) => {
  const current = await definitionAt(tx, row, row.latestVersion);
  const isNew = JSON.stringify(current) !== JSON.stringify(definition);
  const version = isNew ? row.latestVersion + 1 : row.latestVersion;

  if (isNew) {
    await tx.insert(mockVersion).values({ definition, mockId: row.id, version });
    await tx
      .delete(mockVersion)
      .where(
        and(eq(mockVersion.mockId, row.id), lt(mockVersion.version, version - KEPT_VERSIONS + 1)),
      );
  }

  const [updated] = await tx
    .update(mock)
    .set({ ...fields, latestVersion: version, updatedAt: new Date() })
    .where(eq(mock.id, row.id))
    .returning();

  return updated ?? row;
};

export const createMock = async (
  context: ProjectContext,
  input: { definition: Json; managedBy?: ManagedBy | undefined },
) => {
  const read = readDefinition(input.definition);
  const { organizationId } = context;
  const project = await projectSlugOf(context);

  return await context.db.transaction(async (tx) => {
    const taken = await tx.query.mock.findFirst({
      where: { organizationId, slug: read.mock.slug },
    });

    if (taken !== undefined) {
      throw new ORPCError("CONFLICT", {
        message: `This project already has a mock named ${read.mock.slug}.`,
      });
    }

    const row = await insertMock(tx, context, read, input.managedBy ?? "dashboard");

    return mockDetail(row, project, read.definition);
  });
};

/** Publishes `definition` as the mock's next version, or creates the mock when there's none yet. */
export const replaceMock = async (
  context: ProjectContext,
  input: {
    baseVersion?: number | undefined;
    definition: Json;
    managedBy?: ManagedBy | undefined;
    slug: string;
  },
) => {
  const read = readDefinition(input.definition);

  if (read.mock.slug !== input.slug) {
    throw new ORPCError("BAD_REQUEST", {
      message: `A mock can't be renamed: this one is ${input.slug}, and the definition says ${read.mock.slug}.`,
    });
  }

  const project = await projectSlugOf(context);

  return await context.db.transaction(async (tx) => {
    const row = await tx.query.mock.findFirst({
      where: { organizationId: context.organizationId, slug: input.slug },
    });

    if (row === undefined) {
      const created = await insertMock(tx, context, read, input.managedBy ?? "dashboard");

      return mockDetail(created, project, read.definition);
    }

    refuseManaged(context, row, input.managedBy);

    if (input.baseVersion !== undefined && input.baseVersion !== row.latestVersion) {
      throw new ORPCError("CONFLICT", {
        message: `${row.slug} changed since you opened it: version ${row.latestVersion} is out. Reload to edit that one.`,
      });
    }

    const updated = await publish(tx, row, read.definition, {
      managedBy: input.managedBy,
      visibility: read.visibility,
    });

    return mockDetail(updated, project, read.definition);
  });
};

/**
 * Replaces the top-level fields `changes` names, and drops those it sets to null. Only a changed
 * definition publishes a version.
 */
export const updateMock = async (
  context: ProjectContext,
  input: {
    changes: Definition;
    managedBy?: ManagedBy | undefined;
    slug: string;
  },
) => {
  const project = await projectSlugOf(context);

  return await context.db.transaction(async (tx) => {
    const row = await findProjectMock(
      { db: tx, organizationId: context.organizationId },
      input.slug,
    );

    refuseManaged(context, row, input.managedBy);

    const merged = {
      ...(await definitionAt(tx, row, row.latestVersion)),
      ...input.changes,
      slug: row.slug,
    };

    const read = readDefinition(
      Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== null)),
    );

    const updated = await publish(tx, row, read.definition, {
      managedBy: input.managedBy,
      visibility: read.visibility,
    });

    return mockDetail(updated, project, read.definition);
  });
};

export const deleteMock = async (context: ProjectContext, slug: string) => {
  const row = await findProjectMock(context, slug);
  await context.db.delete(mock).where(eq(mock.id, row.id));
};

export const listMocks = async (context: ProjectContext) => {
  const project = await projectSlugOf(context);

  const rows = await context.db.query.mock.findMany({
    orderBy: { updatedAt: "desc" },
    where: { organizationId: context.organizationId },
  });

  return rows.map((row) => mockSummary(row, project));
};

export const listVersions = async (context: ProjectContext, slug: string) => {
  const row = await findProjectMock(context, slug);

  return await context.db
    .select({ createdAt: mockVersion.createdAt, version: mockVersion.version })
    .from(mockVersion)
    .where(eq(mockVersion.mockId, row.id))
    .orderBy(desc(mockVersion.version));
};

/** Publishes an earlier version again, as a new one: history only ever grows. */
export const restoreVersion = async (context: ProjectContext, slug: string, version: number) => {
  const project = await projectSlugOf(context);

  return await context.db.transaction(async (tx) => {
    const row = await findProjectMock({ db: tx, organizationId: context.organizationId }, slug);
    refuseManaged(context, row, undefined);
    const definition = await definitionAt(tx, row, version);

    return mockDetail(await publish(tx, row, definition, {}), project, definition);
  });
};
