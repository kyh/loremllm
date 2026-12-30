import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { z } from "zod";

import { jsonObject } from "../json.ts";
import { parseMock, serializeMock } from "../mock-schema.ts";
import type { Mock } from "../types.ts";
import { openProject } from "./api.ts";
import type { CliContext } from "./context.ts";
import { settingsOf } from "./credentials.ts";
import { CliError, findConfig, findMock, loadProject, mocksDirOf, writtenSlugs } from "./load.ts";

type Api = Awaited<ReturnType<typeof openProject>>;

const hostedMock = z.object({
  managedBy: z.string(),
  path: z.string(),
  slug: z.string(),
  version: z.number(),
});

/** A hosted mock with its definition, as the REST API sends one. */
export const hostedDetail = hostedMock.extend({ definition: jsonObject });

const listHosted = async (api: Api) => await api({ path: "/mocks" }, z.array(hostedMock));

/**
 * The mocks a push uploads: the named ones, or every one that was written. A recording holds real
 * prompts, so it's uploaded only by name.
 */
export const choosePush = (mocks: Mock[], written: Set<string>, names: string[]) =>
  names.length === 0
    ? {
        chosen: mocks.filter((mock) => written.has(mock.slug)),
        skipped: mocks.flatMap((mock) => (written.has(mock.slug) ? [] : [mock.slug])),
      }
    : { chosen: names.map((slug) => findMock(mocks, slug)), skipped: [] };

/** Uploads the project's mocks, which the dashboard then shows read-only. */
export const push = async (args: string[], context: CliContext) => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: { config: { type: "string" }, force: { default: false, type: "boolean" } },
  });

  const { config, mocks } = await loadProject(context.cwd, values.config);

  const written = await writtenSlugs(context.cwd, config);
  const { chosen, skipped } = choosePush(mocks, written, positionals);

  if (skipped.length > 0) {
    context.write(
      `Skipped ${skipped.join(", ")}: recorded from real requests. To upload one, name it: loremllm push ${skipped[0]}\n`,
    );
  }

  if (chosen.length === 0) {
    return 0;
  }

  const uploads = chosen.map((mock) => ({ definition: serializeMock(mock), slug: mock.slug }));
  const api = await openProject(context, config.project);
  const existing = await listHosted(api);
  const hosted = new Map(existing.map((mock) => [mock.slug, mock]));

  const edited = uploads
    .map(({ slug }) => slug)
    .filter((slug) => hosted.get(slug)?.managedBy === "dashboard");

  if (edited.length > 0 && !values.force) {
    throw new CliError(
      `${edited.join(", ")}: made or changed in the dashboard. Push with --force to replace it, after \`loremllm pull\` if you want to keep what's there.`,
    );
  }

  for (const { definition, slug } of uploads) {
    // oxlint-disable-next-line no-await-in-loop -- one at a time, so a refused mock stops the rest and the output says which ones are up
    const { path: address, version } = await api(
      {
        body: definition,
        method: "PUT",
        path: `/mocks/${encodeURIComponent(slug)}?managedBy=config`,
      },
      hostedMock,
    );

    const change = hosted.get(slug)?.version === version ? "unchanged" : `v${String(version)}`;
    context.write(`${slug}  ${change}  ${settingsOf(context).apiUrl}${address}\n`);
  }

  return 0;
};

/** Saves hosted mocks as JSON, where every other command finds them. */
export const pull = async (args: string[], context: CliContext) => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args,
    options: { config: { type: "string" } },
  });

  const config = await findConfig(context.cwd, values.config);
  const api = await openProject(context, config.project);

  const everything = positionals.length === 0 ? await listHosted(api) : [];
  const slugs = positionals.length === 0 ? everything.map(({ slug }) => slug) : positionals;
  const inConfig = new Set(config.mocks.map(({ slug }) => slug));
  const directory = mocksDirOf(context.cwd, config);

  if (slugs.length === 0) {
    context.write("The project has no mocks yet.\n");

    return 0;
  }

  const pulled = await Promise.all(
    slugs
      .filter((slug) => !inConfig.has(slug))
      .map(async (slug) => {
        const { definition } = await api(
          { path: `/mocks/${encodeURIComponent(slug)}` },
          hostedDetail,
        );

        return parseMock(definition);
      }),
  );

  await mkdir(directory, { recursive: true });
  await Promise.all(
    pulled.map(async (mock) => {
      const file = path.join(directory, `${mock.slug}.json`);
      await writeFile(file, `${JSON.stringify(serializeMock(mock), null, 2)}\n`);
      context.write(`${mock.slug}  ${path.relative(context.cwd, file)}\n`);
    }),
  );

  for (const slug of slugs.filter((name) => inConfig.has(name))) {
    context.write(`${slug}  skipped: your config already defines it\n`);
  }

  return 0;
};

const requestPage = z.object({
  requests: z.array(
    z.object({
      at: z.string(),
      id: z.string(),
      prompt: z.string().nullish(),
      result: z.string().nullish(),
      scenario: z.string().nullish(),
      status: z.number(),
    }),
  ),
});

type HostedRequest = z.infer<typeof requestPage>["requests"][number];

const describeRequest = ({ at, prompt, result, scenario, status }: HostedRequest) => {
  const answeredBy = [scenario, result].filter((name) => (name ?? "") !== "").join("/");

  return `${at.slice(11, 19)}  ${String(status)}  ${answeredBy === "" ? "no match" : answeredBy}  ${JSON.stringify(prompt ?? "")}\n`;
};

const FOLLOW_MS = 2000;

/** Prints a hosted mock's latest requests, then each new one until it is stopped. */
export const logs = async (args: string[], context: CliContext) => {
  const { positionals, values } = parseArgs({
    allowNegative: true,
    allowPositionals: true,
    args,
    options: {
      config: { type: "string" },
      follow: { default: true, type: "boolean" },
      limit: { default: "20", type: "string" },
    },
  });

  const [slug] = positionals;

  if (slug === undefined) {
    throw new CliError("Usage: loremllm logs <mock>");
  }

  const limit = z.coerce
    .number("--limit must be a number.")
    .int()
    .min(1, "--limit must be at least 1.")
    .max(100, "--limit must be at most 100.")
    .parse(values.limit);

  const config = await findConfig(context.cwd, values.config);
  const api = await openProject(context, config.project);
  const seen = new Set<string>();

  const printNew = async (query: Record<string, string>) => {
    const { requests } = await api(
      {
        path: `/mocks/${encodeURIComponent(slug)}/requests?${new URLSearchParams(query).toString()}`,
      },
      requestPage,
    );

    for (const request of requests.toReversed()) {
      if (!seen.has(request.id)) {
        seen.add(request.id);
        context.write(describeRequest(request));
      }
    }

    return requests[0]?.at;
  };

  const follow = async (since: string) => {
    await sleep(FOLLOW_MS, undefined, { signal: context.signal });
    await follow((await printNew({ limit: "100", since })) ?? since);
  };

  const startedAt = new Date().toISOString();
  const latest = await printNew({ limit: String(limit) });

  if (values.follow) {
    await follow(latest ?? startedAt);
  }

  return 0;
};

const createdKey = z.object({ key: z.string(), name: z.string() });

/** `keys create`: prints a new project key, and nothing else, so a script can read it. */
export const keys = async ([action, ...args]: string[], context: CliContext) => {
  const { values } = parseArgs({
    args,
    options: {
      config: { type: "string" },
      name: { default: "Command line", type: "string" },
      scope: { multiple: true, type: "string" },
    },
  });

  if (action !== "create" || values.scope === undefined) {
    throw new CliError("Usage: loremllm keys create --scope <scope> [--name <name>]");
  }

  const config = await findConfig(context.cwd, values.config);
  const api = await openProject(context, config.project);

  const { key } = await api(
    { body: { name: values.name, scopes: values.scope }, method: "POST", path: "/keys" },
    createdKey,
  );

  context.write(`${key}\n`);

  return 0;
};
